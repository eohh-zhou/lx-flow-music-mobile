import { memo, useEffect } from 'react';
import { View } from 'react-native';
import InputItem, { type InputItemProps } from '../../components/InputItem';
import { useI18n } from '@/lang';
import { useSettingValue } from '@/store/setting/hook';
import { updateSetting } from '@/core/common';
import { createStyle, toast } from '@/utils/tools';
import Button from '../../components/Button';
import CookieManager from '@react-native-cookies/cookies';
import Text from '@/components/common/Text';
import { useFlowColors } from '@/theme/flow';



const syncCookieToNative = async (cookie: string) => {
  const domain = 'https://music.163.com';
  try {
    // 1. 关键步骤：清除该域名的所有原生Cookie，`true` 表示使用共享存储
    await CookieManager.clearAll(true);

    if (cookie) {
      // 2. 将新的Cookie字符串拆分并逐个设置回原生Cookie Jar
      // 这样可以确保原生层也使用最新的Cookie
      const cookiePairs = cookie.split(';').map(pair => pair.trim());
      for (const pair of cookiePairs) {
        const [name, ...valueParts] = pair.split('=');
        if (name && valueParts.length > 0) {
          await CookieManager.set(domain, {
            name: name.trim(),
            value: valueParts.join('=').trim(),
            domain: '.music.163.com',
            path: '/',
          });
        }
      }
    }
    console.log('Native cookie synchronized successfully.');
  } catch (error) {
    console.error('Failed to sync native cookie:', error);
    toast('Cookie 同步失败，部分请求可能异常', 'long');
  }
};

export default memo(() => {
  const t = useI18n();
  const c = useFlowColors();
  const cookie = useSettingValue('common.wy_cookie');
  const serpApiKey = useSettingValue('common.wy_serpapi_key');
  const isLoggedIn = Boolean(cookie && cookie.trim().length > 10);

  const setCookie = (val: string) => {
    // 先同步到原生层
    void syncCookieToNative(val).then(() => {
      // 再更新应用状态
      updateSetting({ 'common.wy_cookie': val });
    });
  };

  const handleChanged: InputItemProps['onChanged'] = (text, callback) => {
    callback(text);
    setCookie(text);
  };

  const handleSerpApiKeyChanged: InputItemProps['onChanged'] = (text, callback) => {
    callback(text);
    updateSetting({ 'common.wy_serpapi_key': text.trim() });
  };

  const handleShowLoginModal = () => {
    // 触发全局事件
    global.app_event.showWebLogin();
  };

  useEffect(() => {
    const handleCookieSet = (cookie: string) => {
      setCookie(cookie);
    };

    global.app_event.on('wy-cookie-set', handleCookieSet);
    return () => {
      global.app_event.off('wy-cookie-set', handleCookieSet);
    };
  }, []);

  return (
    <View style={styles.content}>
      <View style={styles.statusRow}>
        <Text size={13} color={c.text} style={{ fontWeight: '700' }}>
          网易云音乐账号
        </Text>
        <View style={[styles.statusBadge, { backgroundColor: isLoggedIn ? c.accentSoft : c.glass }]}>
          <Text size={11} color={isLoggedIn ? c.accent : c.muted} style={{ fontWeight: '600' }}>
            {isLoggedIn ? '已连接' : '未登录'}
          </Text>
        </View>
      </View>
      <InputItem
        value={cookie}
        label="网易云 Cookie"
        onChanged={handleChanged}
        placeholder="可点击下方网页登录自动获取，或手动粘贴 Cookie"
      />
      <InputItem
        value={serpApiKey}
        label="SerpApi API Key"
        onChanged={handleSerpApiKeyChanged}
        placeholder="用于网易云搜索补充 Google 搜索结果"
      />
      <View style={styles.btnContainer}>
        <Button onPress={handleShowLoginModal}>{isLoggedIn ? '重新网页登录' : '网页登录'}</Button>
        {isLoggedIn ? (
          <Button
            onPress={() => {
              setCookie('');
              toast('已清除网易云登录状态');
            }}
          >
            退出账号
          </Button>
        ) : null}
      </View>
    </View>
  );
});

const styles = createStyle({
  content: {
    marginTop: 6,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    marginBottom: 4,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 10,
  },
  btnContainer: {
    marginBottom: 8,
    paddingLeft: 20,
    flexDirection: 'row',
    gap: 8,
  },
});
