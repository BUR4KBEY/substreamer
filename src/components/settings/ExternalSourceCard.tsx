import Ionicons from '@react-native-vector-icons/ionicons/static';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useTheme } from '../../hooks/useTheme';
import { configureExternalSource } from '../../services/externalSourceService';
import { externalSourceStore } from '../../store/externalSourceStore';
import { settingsStyles } from '../../styles/settingsStyles';
import { SettingsSectionTitle } from './SettingsSectionTitle';

/**
 * Optional external source (EXTERNAL_SOURCES.md): a separate service that adds music from
 * outside the library to search and can add tracks to it. Saving checks the service's
 * capabilities; empty saves turn the feature off.
 */
export function ExternalSourceCard() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const baseUrl = externalSourceStore((s) => s.baseUrl);
  const source = externalSourceStore((s) => s.source);

  const [input, setInput] = useState(baseUrl ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = useCallback(async () => {
    setSaving(true);
    setError(null);
    const res = await configureExternalSource(input);
    setSaving(false);
    if (res.ok) setInput(externalSourceStore.getState().baseUrl ?? '');
    else setError(res.error);
  }, [input]);

  const status = error
    ? { icon: 'close-circle' as const, color: colors.red, text: t('externalSourceError', { error }) }
    : source
      ? { icon: 'checkmark-circle' as const, color: colors.green ?? colors.primary, text: t('externalSourceConnected', { name: source.name }) }
      : baseUrl
        ? { icon: 'alert-circle' as const, color: colors.orange, text: t('externalSourceNotAnswering') }
        : null;

  return (
    <View style={settingsStyles.section}>
      <SettingsSectionTitle>{t('externalSource')}</SettingsSectionTitle>
      <View style={[settingsStyles.card, settingsStyles.cardPadded, { backgroundColor: colors.card }]}>
        <TextInput
          style={[
            styles.input,
            { backgroundColor: colors.inputBg, color: colors.textPrimary, borderColor: colors.border },
          ]}
          placeholder="https://music.example.com/ext"
          placeholderTextColor={colors.textSecondary}
          value={input}
          onChangeText={setInput}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          returnKeyType="done"
          onSubmitEditing={handleSave}
          editable={!saving}
          accessibilityLabel={t('externalSource')}
        />
        {status && (
          <View style={styles.status}>
            <Ionicons name={status.icon} size={18} color={status.color} />
            <Text style={[styles.statusText, { color: status.color }]} numberOfLines={3}>
              {status.text}
            </Text>
          </View>
        )}
        <Pressable
          onPress={handleSave}
          disabled={saving}
          accessibilityRole="button"
          style={({ pressed }) => [
            styles.saveButton,
            { backgroundColor: colors.primary },
            pressed && settingsStyles.pressed,
            saving && settingsStyles.disabled,
          ]}
        >
          {saving ? (
            <ActivityIndicator size="small" color="#fff" />
          ) : (
            <Ionicons name="checkmark" size={18} color="#fff" />
          )}
          <Text style={styles.saveText}>{saving ? t('testing') : t('save')}</Text>
        </Pressable>
        <Text style={[styles.hint, { color: colors.textSecondary }]}>{t('externalSourceHint')}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  input: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
  },
  status: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
  statusText: { flex: 1, fontSize: 14, lineHeight: 18 },
  saveButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 12,
    paddingVertical: 12,
    marginTop: 12,
  },
  saveText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  hint: { fontSize: 12, lineHeight: 16, marginTop: 10 },
});
