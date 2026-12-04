import { useLocalSearchParams } from 'expo-router';
import { Columns2 } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import { useApiQuery } from '@/api/hooks';
import type { TryOnJob } from '@/api/types';
import { RemoteImage, SimulatedBadge } from '@/components/garment';
import { Card, Chip, EmptyState, Loading, Row, Screen, Txt } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { RADIUS, SPACING } from '@/theme/tokens';

/** Comparaison côte à côte de deux essayages terminés. */
export default function TryOnCompareScreen() {
  const params = useLocalSearchParams<{ a?: string; b?: string }>();
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const jobs = useApiQuery<{ jobs: TryOnJob[] }>(['tryon', 'jobs'], '/tryon');
  const done = (jobs.data?.jobs ?? []).filter((j) => j.status === 'succeeded' && j.resultUrl);
  const [a, setA] = useState<string | null>(params.a ?? null);
  const [b, setB] = useState<string | null>(params.b ?? null);

  // Les deux colonnes doivent toujours montrer deux essayages différents : la sélection par défaut
  // retient le premier puis le suivant, et un choix qui reprend l'essayage de l'autre colonne les échange.
  useEffect(() => {
    if (!done.length) return;
    const nextA = a && done.some((j) => j.id === a) ? a : params.a && done.some((j) => j.id === params.a) ? params.a : done[0]!.id;
    if (nextA !== a) setA(nextA);
    const nextB = b && b !== nextA && done.some((j) => j.id === b) ? b : (done.find((j) => j.id !== nextA)?.id ?? null);
    if (nextB !== b) setB(nextB);
  }, [done, a, b, params.a]);

  const chooseA = (id: string) => {
    if (id === b) setB(a);
    setA(id);
  };
  const chooseB = (id: string) => {
    if (id === a) setA(b);
    setB(id);
  };

  if (jobs.isLoading) return <Screen scroll={false}><Loading /></Screen>;
  if (done.length < 2) {
    return (
      <Screen>
        <EmptyState
          title="Pas assez d’essayages"
          message="Terminez au moins deux essayages pour pouvoir les comparer."
          icon={<Columns2 size={28} color={colors.textMuted} />}
        />
      </Screen>
    );
  }

  const jobA = done.find((j) => j.id === a) ?? done[0]!;
  const jobB = done.find((j) => j.id === b && j.id !== jobA.id) ?? done.find((j) => j.id !== jobA.id)!;
  const columnWidth = (Math.min(width, 900) - SPACING.md * 2 - SPACING.sm) / 2;

  const picker = (label: string, value: string, onChange: (id: string) => void) => (
    <View style={{ gap: 6 }}>
      <Txt variant="label">{label}</Txt>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACING.sm }}>
        {done.map((j) => (
          <Chip key={j.id} label={j.garments.map((g) => g.name).join(' + ')} selected={j.id === value} onPress={() => onChange(j.id)} />
        ))}
      </ScrollView>
    </View>
  );

  return (
    <Screen>
      {picker('Premier essayage', jobA.id, chooseA)}
      {picker('Second essayage', jobB.id, chooseB)}
      <Row gap={SPACING.sm} style={{ alignItems: 'flex-start' }}>
        {[jobA, jobB].map((job) => (
          <Card key={job.id} style={{ width: columnWidth, gap: 6 }}>
            <View>
              <RemoteImage uri={job.resultUrl} style={{ width: '100%', aspectRatio: 3 / 4, borderRadius: RADIUS.sm }} />
              {job.simulated ? <SimulatedBadge /> : null}
            </View>
            <Txt variant="label" numberOfLines={2}>{job.garments.map((g) => g.name).join(' + ')}</Txt>
            <Txt variant="caption" color={colors.textMuted}>
              {job.provider ?? 'fournisseur inconnu'} · {job.generations} génération{job.generations > 1 ? 's' : ''}
              {job.simulated ? ' · essai simulé, sans appel externe' : ''}
            </Txt>
          </Card>
        ))}
      </Row>
    </Screen>
  );
}
