import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Send, Sparkles, Trash2 } from 'lucide-react-native';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { apiRequest, errorMessage } from '@/api/client';
import { useApiQuery } from '@/api/hooks';
import type { Outfit, StylistMessage } from '@/api/types';
import { ProposalCard } from '@/components/garment';
import { useToast } from '@/components/toast';
import { Banner, Button, Chip, EmptyState, Eyebrow, Input, Loading, Row, Txt } from '@/components/ui';
import { useReducedMotion } from '@/theme/motion';
import { useTheme } from '@/theme/ThemeProvider';
import { RADIUS, SPACING } from '@/theme/tokens';
import { confirmDialog } from '@/utils/dialog';

const PROMPTS = [
  'Que porter pour une soirée ?',
  'Une tenue pour le travail',
  'Que porter avec mon favori ?',
  'Une tenue chic et confortable',
  'Une tenue d’été',
  'Une tenue pour le week-end',
];

export default function StylistScreen() {
  const { colors } = useTheme();
  const reducedMotion = useReducedMotion();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ prompt?: string }>();
  const toast = useToast();
  const queryClient = useQueryClient();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const autoSentPromptRef = useRef<string | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const history = useApiQuery<{ messages: StylistMessage[]; llmAvailable: boolean }>(['stylist', 'messages'], '/stylist/messages');
  const messages = history.data?.messages ?? [];

  async function send(content: string) {
    const trimmed = content.trim();
    if (trimmed.length < 2) return;
    setSending(true);
    try {
      await apiRequest<{ message: StylistMessage; engine: string }>('/stylist/messages', { method: 'POST', body: { content: trimmed } });
      setText('');
      await history.refetch();
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: !reducedMotion }), 120);
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    } finally {
      setSending(false);
    }
  }

  useEffect(() => {
    const incoming = params.prompt?.trim();
    if (!incoming || autoSentPromptRef.current === incoming) return;
    autoSentPromptRef.current = incoming;
    void send(incoming);
  }, [params.prompt]);

  async function saveProposal(message: StylistMessage, index: number) {
    const key = `${message.id}:${index}`;
    setSavingKey(key);
    try {
      await apiRequest<{ outfit: Outfit }>('/stylist/proposals/save', { method: 'POST', body: { messageId: message.id, index } });
      toast.show('Tenue enregistrée dans votre dressing.', 'success');
      void queryClient.invalidateQueries({ queryKey: ['outfits'] });
      void queryClient.invalidateQueries({ queryKey: ['home'] });
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    } finally {
      setSavingKey(null);
    }
  }

  async function clear() {
    if (!(await confirmDialog('Effacer la conversation ?', 'Les messages du styliste seront supprimés. Les tenues déjà enregistrées sont conservées.', 'Effacer'))) return;
    try {
      await apiRequest('/stylist/messages', { method: 'DELETE' });
      await history.refetch();
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={{ padding: 18, gap: SPACING.md, maxWidth: 760, width: '100%', alignSelf: 'center' }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }} gap={SPACING.sm}>
            <View style={{ flex: 1, gap: 4 }}>
              <Eyebrow>CONSEIL PERSONNEL</Eyebrow>
              <Txt variant="body" color={colors.textMuted}>
                Décrivez l’occasion, la saison ou un vêtement à porter.
              </Txt>
            </View>
            {messages.length ? (
              <Button label="Effacer" variant="ghost" compact onPress={() => void clear()} icon={<Trash2 size={15} color={colors.danger} />} />
            ) : null}
          </Row>

          {history.data && !history.data.llmAvailable ? (
            <Banner
              tone="info"
              title="Moteur à règles"
              message="Aucun modèle de langage n’est configuré : le styliste compose des tenues à partir de règles explicables (couleurs, occasion, saison). Il ne rédige pas de réponse générée."
            />
          ) : null}

          {history.isLoading ? (
            <Loading />
          ) : messages.length === 0 ? (
            <EmptyState
              title="Demandez une tenue"
              message="Décrivez l’occasion, la saison ou un vêtement à porter : le styliste propose plusieurs tenues composées uniquement avec votre dressing."
              icon={<Sparkles size={24} color={colors.accent} />}
            />
          ) : (
            messages.map((message) => (
              <View key={message.id} style={{ gap: SPACING.sm, alignItems: message.role === 'user' ? 'flex-end' : 'flex-start' }}>
                <View
                  style={{
                    maxWidth: '86%',
                    paddingHorizontal: 14,
                    paddingVertical: 11,
                    borderRadius: RADIUS.md,
                    backgroundColor: message.role === 'user' ? colors.accent : colors.surface,
                    borderWidth: message.role === 'user' ? 0 : 1,
                    borderColor: colors.border,
                  }}
                >
                  <Txt variant="body" color={message.role === 'user' ? colors.onAccent : colors.text}>{message.content}</Txt>
                </View>
                {message.role === 'assistant' && message.engine ? (
                  <Txt variant="caption" color={colors.textMuted}>
                    {message.engine.startsWith('llm') ? `Modèle de langage (${message.engine.slice(4)})` : message.engine === 'rules' ? 'Règles locales' : 'Indisponible'}
                  </Txt>
                ) : null}
                {message.proposals.map((proposal, index) => (
                  <View key={`${message.id}-${index}`} style={{ width: '100%' }}>
                    <ProposalCard
                      proposal={proposal}
                      saving={savingKey === `${message.id}:${index}`}
                      onTryOn={() => router.push({ pathname: '/tryon', params: { garmentIds: proposal.garmentIds.slice(0, 4).join(',') } })}
                      onSave={() => void saveProposal(message, index)}
                    />
                  </View>
                ))}
              </View>
            ))
          )}
        </ScrollView>

        <View
          style={{
            paddingHorizontal: 16,
            paddingTop: 10,
            paddingBottom: Math.max(insets.bottom, 12),
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: colors.border,
            backgroundColor: colors.surface,
          }}
        >
          <View style={{ maxWidth: 760, width: '100%', alignSelf: 'center', gap: SPACING.sm }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACING.sm }}>
              {PROMPTS.map((prompt) => (
                <Chip key={prompt} label={prompt} onPress={() => void send(prompt)} />
              ))}
            </ScrollView>
            <Row gap={SPACING.sm} style={{ alignItems: 'center' }}>
              <Input
                placeholder="Votre demande…"
                value={text}
                onChangeText={setText}
                returnKeyType="send"
                style={{ flex: 1, minWidth: 160 }}
                onSubmitEditing={() => void send(text)}
              />
              <Button label="Envoyer" onPress={() => void send(text)} loading={sending} icon={<Send size={15} color={colors.onAccent} />} compact style={{ minHeight: 46 }} />
            </Row>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
