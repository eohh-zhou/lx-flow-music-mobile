import { memo, useEffect, useState } from 'react'
import {
  ActivityIndicator,
  Image as RNImage,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import Text from '@/components/common/Text'
import Image from '@/components/common/Image'
import FlowIcon from '@/components/common/FlowIcon'
import { Icon } from '@/components/common/Icon'
import { useFlowColors } from '@/theme/flow'
import { openSettingSection } from '@/core/flowNavigation'
import {
  PROFILE_BG_PRESETS,
  pickAndSaveProfileImage,
  resetProfileImage,
  updateUserProfile,
  type ProfileBgPreset,
  type UserProfile,
} from '@/core/userProfile'
import { toast } from '@/utils/tools'

interface Props {
  visible: boolean
  profile: UserProfile
  fallbackAvatar: string
  onClose: () => void
}

const HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 }

export default memo(({ visible, profile, fallbackAvatar, onClose }: Props) => {
  const c = useFlowColors()
  const [nickname, setNickname] = useState(profile.nickname)
  const [statusText, setStatusText] = useState(profile.statusText)
  const [picking, setPicking] = useState<'avatar' | 'bg' | null>(null)
  const [saving, setSaving] = useState(false)
  const [avatarPreviewFailed, setAvatarPreviewFailed] = useState(false)
  const [bgPreviewFailed, setBgPreviewFailed] = useState(false)

  useEffect(() => {
    if (visible) {
      setNickname(profile.nickname)
      setStatusText(profile.statusText)
    }
  }, [visible, profile.nickname, profile.statusText])

  useEffect(() => {
    setAvatarPreviewFailed(false)
  }, [profile.avatarPath])

  useEffect(() => {
    setBgPreviewFailed(false)
  }, [profile.bgPath])

  const handlePickImage = async (kind: 'avatar' | 'bg') => {
    if (picking) return
    setPicking(kind)
    try {
      const savedPath = await pickAndSaveProfileImage(kind)
      if (savedPath) {
        toast(kind === 'avatar' ? '头像已更新' : '背景图已更新')
      }
    } catch (err: any) {
      toast(err?.message || '选择图片失败，请重试')
    } finally {
      setPicking(null)
    }
  }

  const handleSelectPreset = async (preset: ProfileBgPreset) => {
    await updateUserProfile({ bgPreset: preset, bgPath: '' })
  }

  const handleSaveText = async () => {
    if (saving) return
    setSaving(true)
    try {
      await updateUserProfile({
        nickname: nickname.trim() || '我的音乐主页',
        statusText: statusText.trim(),
      })
      toast('主页资料已保存')
      onClose()
    } finally {
      setSaving(false)
    }
  }

  const toLocalUri = (p: string) => {
    const t = p.trim()
    if (!t) return ''
    return t.startsWith('/') ? `file://${t}` : t
  }
  const customAvatarUri = toLocalUri(profile.avatarPath)
  const customBgUri = toLocalUri(profile.bgPath)
  const previewAvatar = !avatarPreviewFailed && customAvatarUri ? customAvatarUri : fallbackAvatar
  const activePreset =
    PROFILE_BG_PRESETS.find((p) => p.id === profile.bgPreset) ?? PROFILE_BG_PRESETS[0]

  return (
    <Modal visible={visible} transparent statusBarTranslucent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={modalStyles.overlay}
      >
        <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={onClose} />
        <View
          style={[
            modalStyles.sheet,
            { backgroundColor: c.dark ? c.surface : '#FFFFFF', borderColor: c.glassLine },
          ]}
        >
          <View style={modalStyles.handleBar}>
            <View style={[modalStyles.handle, { backgroundColor: c.line }]} />
          </View>

          <View style={modalStyles.header}>
            <Text size={17} color={c.text} style={{ fontWeight: '700' }}>
              装扮与个人主页
            </Text>
            <TouchableOpacity onPress={onClose} hitSlop={HIT_SLOP} style={modalStyles.closeBtn}>
              <Icon name="close" rawSize={18} color={c.muted} />
            </TouchableOpacity>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={modalStyles.body}>
            {/* 头像与背景图自定义 */}
            <View style={modalStyles.mediaRow}>
              <TouchableOpacity
                activeOpacity={0.82}
                onPress={() => {
                  void handlePickImage('avatar')
                }}
                style={[modalStyles.mediaCard, { backgroundColor: c.card, borderColor: c.line }]}
              >
                <View style={modalStyles.avatarPreviewWrap}>
                  {previewAvatar ? (
                    previewAvatar.startsWith('file://') || previewAvatar.startsWith('content://') ? (
                      <RNImage
                        source={{ uri: previewAvatar }}
                        style={modalStyles.avatarPreview}
                        resizeMode="cover"
                        onError={() => setAvatarPreviewFailed(true)}
                      />
                    ) : (
                      <Image
                        url={previewAvatar}
                        style={modalStyles.avatarPreview}
                        onError={() => setAvatarPreviewFailed(true)}
                      />
                    )
                  ) : (
                    <View style={[modalStyles.avatarFallback, { backgroundColor: c.accentSoft }]}>
                      <FlowIcon name="svg:artist" size={24} color={c.accent} />
                    </View>
                  )}
                  {picking === 'avatar' ? (
                    <View style={modalStyles.loadingMask}>
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    </View>
                  ) : null}
                </View>
                <Text size={13} color={c.text} style={{ fontWeight: '700' }}>
                  更换头像
                </Text>
                <Text size={11} color={c.muted}>
                  从相册选择图片
                </Text>
                {!!profile.avatarPath && (
                  <TouchableOpacity
                    hitSlop={HIT_SLOP}
                    onPress={() => {
                      void resetProfileImage('avatar').then(() => toast('已恢复默认头像'))
                    }}
                    style={modalStyles.resetLink}
                  >
                    <Text size={11} color={c.accent}>
                      恢复默认
                    </Text>
                  </TouchableOpacity>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.82}
                onPress={() => {
                  void handlePickImage('bg')
                }}
                style={[modalStyles.mediaCard, { backgroundColor: c.card, borderColor: c.line }]}
              >
                <View style={[modalStyles.bgPreviewWrap, { backgroundColor: activePreset.swatch[0] }]}>
                  <View
                    style={[
                      modalStyles.bgPreviewLower,
                      { backgroundColor: activePreset.swatch[1] },
                    ]}
                  />
                  {customBgUri && !bgPreviewFailed ? (
                    <RNImage
                      source={{ uri: customBgUri }}
                      style={StyleSheet.absoluteFill}
                      resizeMode="cover"
                      onError={() => setBgPreviewFailed(true)}
                    />
                  ) : (
                    <FlowIcon name="album" size={22} color="rgba(255,255,255,0.88)" />
                  )}
                  {picking === 'bg' ? (
                    <View style={modalStyles.loadingMask}>
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    </View>
                  ) : null}
                </View>
                <Text size={13} color={c.text} style={{ fontWeight: '700' }}>
                  更换背景图
                </Text>
                <Text size={11} color={c.muted}>
                  从相册选择壁纸
                </Text>
                {!!profile.bgPath && (
                  <TouchableOpacity
                    hitSlop={HIT_SLOP}
                    onPress={() => {
                      void resetProfileImage('bg').then(() => toast('已恢复预设背景'))
                    }}
                    style={modalStyles.resetLink}
                  >
                    <Text size={11} color={c.accent}>
                      使用预设
                    </Text>
                  </TouchableOpacity>
                )}
              </TouchableOpacity>
            </View>

            {/* 内置精选背景预设 */}
            <View style={{ gap: 8 }}>
              <Text size={13} color={c.text} style={{ fontWeight: '700' }}>
                内置氛围背景
              </Text>
              <View style={modalStyles.presetRow}>
                {PROFILE_BG_PRESETS.map((preset) => {
                  const active = !profile.bgPath && profile.bgPreset === preset.id
                  return (
                    <TouchableOpacity
                      key={preset.id}
                      activeOpacity={0.82}
                      onPress={() => {
                        void handleSelectPreset(preset.id)
                      }}
                      style={modalStyles.presetItem}
                    >
                      <View
                        style={[
                          modalStyles.presetSwatch,
                          {
                            backgroundColor: preset.swatch[0],
                            borderColor: active ? c.accent : 'transparent',
                            borderWidth: active ? 2 : 0,
                          },
                        ]}
                      >
                        <View
                          style={[
                            modalStyles.presetSwatchLower,
                            { backgroundColor: preset.swatch[1] },
                          ]}
                        />
                      </View>
                      <Text
                        size={11}
                        color={active ? c.accent : c.muted}
                        style={{ fontWeight: active ? '700' : '500' }}
                        numberOfLines={1}
                      >
                        {preset.label}
                      </Text>
                    </TouchableOpacity>
                  )
                })}
              </View>
            </View>

            {/* 昵称与个人状态 */}
            <View style={{ gap: 10 }}>
              <View style={{ gap: 6 }}>
                <Text size={13} color={c.text} style={{ fontWeight: '700' }}>
                  主页昵称
                </Text>
                <TextInput
                  value={nickname}
                  onChangeText={setNickname}
                  placeholder="输入你的昵称"
                  placeholderTextColor={c.muted}
                  maxLength={24}
                  style={[
                    modalStyles.input,
                    { backgroundColor: c.card, color: c.text, borderColor: c.line },
                  ]}
                />
              </View>

              <View style={{ gap: 6 }}>
                <Text size={13} color={c.text} style={{ fontWeight: '700' }}>
                  个人状态 / 签名
                </Text>
                <TextInput
                  value={statusText}
                  onChangeText={setStatusText}
                  placeholder="例如：正在单曲循环、今日心情很好..."
                  placeholderTextColor={c.muted}
                  maxLength={32}
                  style={[
                    modalStyles.input,
                    { backgroundColor: c.card, color: c.text, borderColor: c.line },
                  ]}
                />
              </View>
            </View>

            {/* 跳转应用主题色设置 */}
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => {
                onClose()
                openSettingSection('basic')
              }}
              style={[modalStyles.themeShortcut, { backgroundColor: c.card, borderColor: c.line }]}
            >
              <FlowIcon name="svg:dress" size={18} color={c.accent} />
              <Text size={13} color={c.text} style={{ flex: 1, fontWeight: '600' }}>
                更多外观与主题配色设置
              </Text>
              <Icon name="chevron-right" rawSize={15} color={c.muted} />
            </TouchableOpacity>
          </ScrollView>

          <View style={[modalStyles.footer, { borderTopColor: c.line }]}>
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => {
                void handleSaveText()
              }}
              style={[modalStyles.saveBtn, { backgroundColor: c.accent }]}
            >
              <Text size={14} color={c.onAccent} style={{ fontWeight: '700' }}>
                {saving ? '保存中…' : '保存修改'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
})

const modalStyles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.48)',
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '86%',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  handleBar: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 4,
  },
  handle: {
    width: 38,
    height: 4,
    borderRadius: 2,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    paddingHorizontal: 20,
    paddingBottom: 16,
    gap: 18,
  },
  mediaRow: {
    flexDirection: 'row',
    gap: 12,
  },
  mediaCard: {
    flex: 1,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    alignItems: 'center',
    gap: 6,
  },
  avatarPreviewWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    overflow: 'hidden',
    marginBottom: 2,
  },
  avatarPreview: {
    width: 56,
    height: 56,
    borderRadius: 28,
  },
  avatarFallback: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bgPreviewWrap: {
    width: 82,
    height: 56,
    borderRadius: 12,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  bgPreviewLower: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '52%',
    opacity: 0.85,
  },
  loadingMask: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  resetLink: {
    marginTop: 2,
    paddingVertical: 2,
  },
  presetRow: {
    flexDirection: 'row',
    gap: 8,
  },
  presetItem: {
    flex: 1,
    alignItems: 'center',
    gap: 5,
  },
  presetSwatch: {
    width: '100%',
    height: 38,
    borderRadius: 11,
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  presetSwatchLower: {
    height: '48%',
    width: '100%',
    opacity: 0.85,
  },
  input: {
    minHeight: 44,
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    fontSize: 14,
  },
  themeShortcut: {
    minHeight: 46,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 22,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  saveBtn: {
    minHeight: 46,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
