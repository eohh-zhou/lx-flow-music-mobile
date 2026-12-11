package com.lxnetease.music.mobile.recognizer;

import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Native Android HTTP recognition client for NetEase Cloud Music AFP and Shazam Discovery v5.
 *
 * Executes fingerprinting + HTTPS matching completely off the JS thread on native worker pools,
 * so foreground recognition never freezes UI animations and background floating recognition
 * continues working reliably even when Android throttles React Native JS timers.
 */
public final class NativeRecognizerClient {
  private static final String TAG = "NativeRecognizerClient";
  private static final String NETEASE_MATCH_URL = "https://interface.music.163.com/api/music/audio/match";

  private static final ExecutorService WORKER_POOL = Executors.newCachedThreadPool();

  public static final class RecognizedItem {
    public String id;
    public String title;
    public String artist;
    public String album;
    public String cover;
    public long durationMs;
    public int offsetSeconds = -1;
    public String releaseYear;
    public String lyricSnippet;
    public String engine;
    public double score;
    public String wySongId;
    public String shazamKey;
    public long recognizedAt;

    public JSONObject toJson() {
      JSONObject obj = new JSONObject();
      try {
        obj.put("id", id != null ? id : "");
        obj.put("title", title != null ? title : "");
        obj.put("artist", artist != null ? artist : "未知歌手");
        obj.put("album", album != null ? album : "");
        obj.put("cover", cover != null ? cover : "");
        if (durationMs > 0) obj.put("durationMs", durationMs);
        if (offsetSeconds >= 0) obj.put("offsetSeconds", offsetSeconds);
        if (releaseYear != null && !releaseYear.isEmpty()) obj.put("releaseYear", releaseYear);
        if (lyricSnippet != null && !lyricSnippet.isEmpty()) obj.put("lyricSnippet", lyricSnippet);
        obj.put("engine", engine != null ? engine : "netease");
        obj.put("score", score);
        if (wySongId != null && !wySongId.isEmpty()) obj.put("wySongId", wySongId);
        if (shazamKey != null && !shazamKey.isEmpty()) obj.put("shazamKey", shazamKey);
        obj.put("recognizedAt", recognizedAt);
      } catch (Exception ignored) {
      }
      return obj;
    }
  }

  public static final class RecognitionOutcome {
    public final List<RecognizedItem> tracks;
    public final boolean allErrored;
    public final String errorSummary;
    public final int neteasePeaks;
    public final int shazamPeaks;
    public final long elapsedMs;

    public RecognitionOutcome(
      List<RecognizedItem> tracks,
      boolean allErrored,
      String errorSummary,
      int neteasePeaks,
      int shazamPeaks,
      long elapsedMs
    ) {
      this.tracks = tracks;
      this.allErrored = allErrored;
      this.errorSummary = errorSummary;
      this.neteasePeaks = neteasePeaks;
      this.shazamPeaks = shazamPeaks;
      this.elapsedMs = elapsedMs;
    }
  }

  private NativeRecognizerClient() {}

  /**
   * Run native fingerprinting + concurrent HTTPS matching on 16kHz mono PCM samples.
   * In "dual" mode, once NetEase (fast domestic server) hits, waits at most 650ms for Shazam
   * to enrich metadata so international network jitter never delays recognition results.
   */
  public static RecognitionOutcome recognize(short[] samples16k, String mode) {
    long startMs = System.currentTimeMillis();
    boolean runNetEase = !"shazam".equals(mode);
    boolean runShazam = !"netease".equals(mode);

    final List<RecognizedItem> neteaseTracks = new ArrayList<>();
    final List<RecognizedItem> shazamTracks = new ArrayList<>();
    final String[] errors = new String[2];
    final int[] peakCounts = new int[2];

    CountDownLatch neDone = new CountDownLatch(runNetEase ? 1 : 0);
    CountDownLatch shDone = new CountDownLatch(runShazam ? 1 : 0);

    if (runNetEase) {
      WORKER_POOL.execute(() -> {
        try {
          NativeFingerprintEngine.NetEaseResult fp =
            NativeFingerprintEngine.buildNetEaseFingerprint(samples16k);
          peakCounts[0] = fp.peakCount;
          if (!fp.audioFP.isEmpty() && fp.peakCount >= 4) {
            List<RecognizedItem> found = queryNetEase(fp);
            synchronized (neteaseTracks) {
              neteaseTracks.addAll(found);
            }
          }
        } catch (Exception err) {
          Log.w(TAG, "NetEase recognition error: " + err.getMessage());
          errors[0] = "网易云：" + err.getMessage();
        } finally {
          neDone.countDown();
        }
      });
    }

    if (runShazam) {
      WORKER_POOL.execute(() -> {
        try {
          NativeFingerprintEngine.ShazamResult fp =
            NativeFingerprintEngine.buildShazamFingerprint(samples16k);
          peakCounts[1] = fp.peakCount;
          if (!fp.uri.isEmpty() && fp.peakCount >= 4) {
            List<RecognizedItem> found = queryShazam(fp);
            synchronized (shazamTracks) {
              shazamTracks.addAll(found);
            }
          }
        } catch (Exception err) {
          Log.w(TAG, "Shazam recognition error: " + err.getMessage());
          errors[1] = "Shazam：" + err.getMessage();
        } finally {
          shDone.countDown();
        }
      });
    }

    try {
      if (runNetEase && runShazam) {
        // Wait for NetEase first (typically 200-700ms); if it hits, give Shazam a short grace window
        neDone.await(7500, TimeUnit.MILLISECONDS);
        boolean neHit;
        synchronized (neteaseTracks) {
          neHit = !neteaseTracks.isEmpty();
        }
        shDone.await(neHit ? 650 : 7000, TimeUnit.MILLISECONDS);
      } else if (runNetEase) {
        neDone.await(8500, TimeUnit.MILLISECONDS);
      } else if (runShazam) {
        shDone.await(8500, TimeUnit.MILLISECONDS);
      }
    } catch (InterruptedException ignored) {
      Thread.currentThread().interrupt();
    }

    List<RecognizedItem> combined = new ArrayList<>();
    synchronized (neteaseTracks) {
      combined.addAll(neteaseTracks);
    }
    synchronized (shazamTracks) {
      combined.addAll(shazamTracks);
    }

    List<RecognizedItem> merged = mergeTracks(combined);
    int attempted = (runNetEase ? 1 : 0) + (runShazam ? 1 : 0);
    int errCount = (runNetEase && errors[0] != null ? 1 : 0) + (runShazam && errors[1] != null ? 1 : 0);
    boolean allErrored = attempted > 0 && errCount == attempted && merged.isEmpty();

    StringBuilder errSummary = new StringBuilder();
    if (errors[0] != null) errSummary.append(errors[0]);
    if (errors[1] != null) {
      if (errSummary.length() > 0) errSummary.append("；");
      errSummary.append(errors[1]);
    }

    long elapsed = System.currentTimeMillis() - startMs;
    return new RecognitionOutcome(
      merged,
      allErrored,
      errSummary.toString(),
      peakCounts[0],
      peakCounts[1],
      elapsed
    );
  }

  private static List<RecognizedItem> queryNetEase(NativeFingerprintEngine.NetEaseResult fp) throws Exception {
    String formBody =
      "sessionId=" + URLEncoder.encode(UUID.randomUUID().toString(), "UTF-8")
        + "&algorithmCode=shazam_v2"
        + "&duration=" + fp.duration
        + "&rawdata=" + URLEncoder.encode(fp.audioFP, "UTF-8")
        + "&times=2"
        + "&decrypt=1";

    HttpURLConnection conn = (HttpURLConnection) new URL(NETEASE_MATCH_URL).openConnection();
    try {
      conn.setRequestMethod("POST");
      conn.setConnectTimeout(6000);
      conn.setReadTimeout(7000);
      conn.setDoOutput(true);
      conn.setRequestProperty("Accept", "*/*");
      conn.setRequestProperty("Accept-Language", "zh-CN,zh-TW;q=0.9,zh;q=0.8");
      conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8");
      conn.setRequestProperty("Cache-Control", "no-cache");
      conn.setRequestProperty(
        "User-Agent",
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
      );

      byte[] payload = formBody.getBytes(StandardCharsets.UTF_8);
      conn.setFixedLengthStreamingMode(payload.length);
      try (OutputStream os = conn.getOutputStream()) {
        os.write(payload);
        os.flush();
      }

      int code = conn.getResponseCode();
      String responseText = readBody(code >= 200 && code < 400 ? conn.getInputStream() : conn.getErrorStream());
      if (code != 200) {
        throw new IllegalStateException("HTTP " + code);
      }

      JSONObject json = new JSONObject(responseText);
      int apiCode = json.optInt("code", 200);
      if (apiCode != 200) {
        throw new IllegalStateException("接口返回 code " + apiCode);
      }
      return parseNetEaseResponse(json);
    } finally {
      conn.disconnect();
    }
  }

  private static List<RecognizedItem> parseNetEaseResponse(JSONObject root) {
    List<RecognizedItem> out = new ArrayList<>();
    JSONObject data = root.optJSONObject("data");
    JSONArray list = data != null ? data.optJSONArray("result") : root.optJSONArray("result");
    if (list == null || list.length() == 0) return out;

    Set<String> seen = new HashSet<>();
    long now = System.currentTimeMillis();
    for (int i = 0; i < list.length(); i++) {
      JSONObject entry = list.optJSONObject(i);
      if (entry == null) continue;
      JSONObject song = entry.optJSONObject("song");
      if (song == null) song = entry;
      String name = song.optString("name", "").trim();
      if (name.isEmpty()) continue;

      long idNum = song.optLong("id", 0L);
      String songId = idNum > 0 ? String.valueOf(idNum) : "";
      String key = !songId.isEmpty() ? songId : (name + "_" + i);
      if (seen.contains(key)) continue;
      seen.add(key);

      JSONArray arArr = song.optJSONArray("artists");
      if (arArr == null) arArr = song.optJSONArray("ar");
      StringBuilder artists = new StringBuilder();
      if (arArr != null) {
        for (int j = 0; j < arArr.length(); j++) {
          JSONObject a = arArr.optJSONObject(j);
          String an = a != null ? a.optString("name", "").trim() : "";
          if (!an.isEmpty()) {
            if (artists.length() > 0) artists.append(" / ");
            artists.append(an);
          }
        }
      }

      JSONObject albumObj = song.optJSONObject("album");
      if (albumObj == null) albumObj = song.optJSONObject("al");
      String albumName = albumObj != null ? albumObj.optString("name", "").trim() : "";
      String cover = albumObj != null
        ? albumObj.optString("picUrl", albumObj.optString("blurPicUrl", "")).trim()
        : "";
      if (cover.startsWith("http://")) cover = "https://" + cover.substring(7);

      long durationMs = song.optLong("duration", song.optLong("dt", 0L));
      long startTimeMs = entry.optLong("startTime", 0L);
      int offsetSec = -1;
      if (startTimeMs > 0) {
        int candidateSec = (int) Math.round(startTimeMs / 1000.0);
        if (durationMs <= 0 || candidateSec < (int) Math.ceil(durationMs / 1000.0)) {
          offsetSec = candidateSec;
        }
      }

      RecognizedItem item = new RecognizedItem();
      item.id = "netease_" + key;
      item.title = name;
      item.artist = artists.length() > 0 ? artists.toString() : "未知歌手";
      item.album = albumName;
      item.cover = cover;
      item.durationMs = durationMs;
      item.offsetSeconds = offsetSec;
      item.engine = "netease";
      item.score = Math.max(0.65, 0.96 - i * 0.04);
      item.wySongId = songId;
      item.recognizedAt = now;
      out.add(item);
    }
    return out;
  }

  private static List<RecognizedItem> queryShazam(NativeFingerprintEngine.ShazamResult fp) throws Exception {
    String uuid1 = UUID.randomUUID().toString().toUpperCase(Locale.US);
    String uuid2 = UUID.randomUUID().toString().toUpperCase(Locale.US);
    String endpoint =
      "https://amp.shazam.com/discovery/v5/zh/CN/iphone/-/tag/"
        + uuid1 + "/" + uuid2
        + "?sync=true&webv3=true&sampling=true&connected=&shazamapiversion=v3&sharehub=true&hubv5minorversion=v5.1&hidelb=true&video=v3";

    JSONObject sigObj = new JSONObject();
    sigObj.put("uri", fp.uri);
    sigObj.put("samplems", fp.durationMs);

    JSONObject payloadObj = new JSONObject();
    payloadObj.put("timezone", "Asia/Shanghai");
    payloadObj.put("signature", sigObj);
    payloadObj.put("timestamp", System.currentTimeMillis());
    payloadObj.put("context", new JSONObject());
    payloadObj.put("geolocation", new JSONObject());

    byte[] payload = payloadObj.toString().getBytes(StandardCharsets.UTF_8);

    HttpURLConnection conn = (HttpURLConnection) new URL(endpoint).openConnection();
    try {
      conn.setRequestMethod("POST");
      conn.setConnectTimeout(5500);
      conn.setReadTimeout(6500);
      conn.setDoOutput(true);
      conn.setRequestProperty("X-Shazam-Platform", "IPHONE");
      conn.setRequestProperty("X-Shazam-AppVersion", "14.1.0");
      conn.setRequestProperty("Accept", "*/*");
      conn.setRequestProperty("Content-Type", "application/json");
      conn.setRequestProperty("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8");
      conn.setRequestProperty("User-Agent", "Shazam/14.1.0 CFNetwork/1404.0.5 Darwin/22.3.0");
      conn.setFixedLengthStreamingMode(payload.length);

      try (OutputStream os = conn.getOutputStream()) {
        os.write(payload);
        os.flush();
      }

      int code = conn.getResponseCode();
      String responseText = readBody(code >= 200 && code < 400 ? conn.getInputStream() : conn.getErrorStream());
      if (code != 200) {
        throw new IllegalStateException("HTTP " + code);
      }
      return parseShazamResponse(new JSONObject(responseText));
    } finally {
      conn.disconnect();
    }
  }

  private static List<RecognizedItem> parseShazamResponse(JSONObject root) {
    List<RecognizedItem> out = new ArrayList<>();
    JSONArray matches = root.optJSONArray("matches");
    JSONObject track = root.optJSONObject("track");
    if (matches == null || matches.length() == 0 || track == null) return out;

    String title = track.optString("title", "").trim();
    if (title.isEmpty()) return out;
    String subtitle = track.optString("subtitle", "未知歌手").trim();
    String key = track.optString("key", "").trim();

    String album = "";
    String releaseYear = null;
    String lyricSnippet = null;
    JSONArray sections = track.optJSONArray("sections");
    if (sections != null) {
      for (int i = 0; i < sections.length(); i++) {
        JSONObject sec = sections.optJSONObject(i);
        if (sec == null) continue;
        String type = sec.optString("type", "");
        if ("SONG".equals(type)) {
          JSONArray meta = sec.optJSONArray("metadata");
          if (meta != null) {
            for (int m = 0; m < meta.length(); m++) {
              JSONObject item = meta.optJSONObject(m);
              if (item == null) continue;
              String mt = item.optString("title", "");
              String mv = item.optString("text", "").trim();
              if ("Album".equals(mt) || "专辑".equals(mt)) album = mv;
              else if ("Released".equals(mt) || "发行时间".equals(mt)) releaseYear = mv;
            }
          }
        } else if ("LYRICS".equals(type)) {
          JSONArray lines = sec.optJSONArray("text");
          if (lines != null && lines.length() > 0) {
            StringBuilder lrc = new StringBuilder();
            int added = 0;
            for (int l = 0; l < lines.length() && added < 4; l++) {
              String line = lines.optString(l, "").trim();
              if (!line.isEmpty()) {
                if (lrc.length() > 0) lrc.append("\n");
                lrc.append(line);
                added++;
              }
            }
            if (lrc.length() > 0) lyricSnippet = lrc.toString();
          }
        }
      }
    }

    JSONObject images = track.optJSONObject("images");
    String cover = "";
    if (images != null) {
      cover = images.optString("coverarthq", images.optString("coverart", images.optString("background", ""))).trim();
      if (cover.startsWith("http://")) cover = "https://" + cover.substring(7);
    }

    int offsetSec = -1;
    JSONObject firstMatch = matches.optJSONObject(0);
    if (firstMatch != null && firstMatch.has("offset")) {
      double off = firstMatch.optDouble("offset", -1.0);
      if (!Double.isNaN(off) && !Double.isInfinite(off) && off >= 0) {
        offsetSec = (int) Math.round(off);
      }
    }

    RecognizedItem item = new RecognizedItem();
    item.id = "shazam_" + (!key.isEmpty() ? key : (title + "_" + subtitle));
    item.title = title;
    item.artist = subtitle.isEmpty() ? "未知歌手" : subtitle;
    item.album = album;
    item.cover = cover;
    item.releaseYear = releaseYear;
    item.offsetSeconds = offsetSec;
    item.lyricSnippet = lyricSnippet;
    item.engine = "shazam";
    item.score = 0.92;
    item.shazamKey = key;
    item.recognizedAt = System.currentTimeMillis();
    out.add(item);
    return out;
  }

  private static String normalizeBase(String s) {
    if (s == null) return "";
    return s.toLowerCase(Locale.ROOT)
      .replaceAll("\\([^)]*\\)|（[^）]*）|\\[[^\\]]*\\]|【[^】]*】", "")
      .replaceAll("[\\s\\-_'\".,!?·/、:：;；]+", "");
  }

  private static List<RecognizedItem> mergeTracks(List<RecognizedItem> tracks) {
    if (tracks.isEmpty()) return tracks;
    List<RecognizedItem> merged = new ArrayList<>();
    Map<String, Integer> idxByKey = new HashMap<>();

    for (RecognizedItem item : tracks) {
      String titleKey = normalizeBase(item.title);
      String artistKey = normalizeBase(item.artist.split("[/、,&，]+")[0]);
      String key = titleKey + "::" + artistKey;
      Integer existingIdx = idxByKey.get(key);
      if (existingIdx == null && titleKey.length() >= 2) {
        for (int i = 0; i < merged.size(); i++) {
          RecognizedItem m = merged.get(i);
          if (!m.engine.equals(item.engine) && normalizeBase(m.title).equals(titleKey)) {
            existingIdx = i;
            break;
          }
        }
      }

      if (existingIdx != null) {
        RecognizedItem existing = merged.get(existingIdx);
        boolean preferNew = "netease".equals(item.engine) && !"netease".equals(existing.engine);
        RecognizedItem primary = preferNew ? item : existing;
        RecognizedItem secondary = preferNew ? existing : item;

        if ((primary.cover == null || primary.cover.isEmpty()) && secondary.cover != null) primary.cover = secondary.cover;
        if ((primary.album == null || primary.album.isEmpty()) && secondary.album != null) primary.album = secondary.album;
        if (primary.releaseYear == null && secondary.releaseYear != null) primary.releaseYear = secondary.releaseYear;
        if (primary.offsetSeconds < 0 && secondary.offsetSeconds >= 0) primary.offsetSeconds = secondary.offsetSeconds;
        if (primary.lyricSnippet == null && secondary.lyricSnippet != null) primary.lyricSnippet = secondary.lyricSnippet;
        if ((primary.wySongId == null || primary.wySongId.isEmpty()) && secondary.wySongId != null) primary.wySongId = secondary.wySongId;
        if ((primary.shazamKey == null || primary.shazamKey.isEmpty()) && secondary.shazamKey != null) primary.shazamKey = secondary.shazamKey;
        primary.score = Math.min(0.99, Math.max(primary.score, secondary.score) + 0.05);
        merged.set(existingIdx, primary);
        idxByKey.put(key, existingIdx);
      } else {
        idxByKey.put(key, merged.size());
        merged.add(item);
      }
    }

    merged.sort((a, b) -> {
      int cmp = Double.compare(b.score, a.score);
      if (cmp != 0) return cmp;
      if (!a.engine.equals(b.engine)) return "netease".equals(a.engine) ? -1 : 1;
      return 0;
    });
    return merged.size() > 6 ? new ArrayList<>(merged.subList(0, 6)) : merged;
  }

  private static String readBody(InputStream is) throws Exception {
    if (is == null) return "";
    StringBuilder sb = new StringBuilder();
    try (BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
      String line;
      while ((line = br.readLine()) != null) {
        sb.append(line);
      }
    }
    return sb.toString();
  }
}
