import { useQueryClient } from '@tanstack/react-query';
import { Plus, Tag, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { apiRequest, errorMessage } from '@/api/client';
import { useApiQuery } from '@/api/hooks';
import type { CategoryDef, CustomCategory } from '@/api/types';
import { useToast } from '@/components/toast';
import { Badge, Banner, Button, Card, Divider, EmptyState, Input, Loading, PageHeader, Row, Screen, SectionTitle, Txt } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { confirmDialog } from '@/utils/dialog';

/** Catégories personnalisées du dressing (les catégories système ne peuvent pas être supprimées). */
export default function CategoriesScreen() {
  const { colors } = useTheme();
  const toast = useToast();
  const queryClient = useQueryClient();
  const categories = useApiQuery<{ system: CategoryDef[]; custom: CustomCategory[] }>(['wardrobe', 'categories'], '/wardrobe/categories');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function add() {
    if (name.trim().length < 2) {
      setError('Le nom doit contenir au moins 2 caractères.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiRequest('/wardrobe/categories', { method: 'POST', body: { name: name.trim() } });
      setName('');
      void queryClient.invalidateQueries({ queryKey: ['wardrobe', 'categories'] });
      toast.show('Catégorie créée.', 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function remove(category: CustomCategory) {
    if (!(await confirmDialog('Supprimer cette catégorie ?', 'Elle doit être vide : déplacez d’abord les vêtements qui y sont classés.', 'Supprimer'))) return;
    try {
      await apiRequest(`/wardrobe/categories/${category.id}`, { method: 'DELETE' });
      void queryClient.invalidateQueries({ queryKey: ['wardrobe', 'categories'] });
      toast.show('Catégorie supprimée.', 'info');
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    }
  }

  return (
    <Screen>
      <PageHeader
        eyebrow="ORGANISATION"
        title="Catégories personnalisées"
        subtitle="Complétez les catégories de base. Les catégories personnalisées sont traitées comme accessoires pour les tenues."
      />

      <Card style={{ gap: 10 }}>
        <Input label="Nouvelle catégorie" value={name} onChangeText={setName} placeholder="Ex. : Écharpes" />
        {error ? <Banner tone="error" title="Erreur" message={error} /> : null}
        <Button label="Créer" onPress={() => void add()} loading={saving} icon={<Plus size={17} color={colors.onAccent} />} />
      </Card>

      <SectionTitle>Vos catégories</SectionTitle>
      {categories.isLoading ? (
        <Loading />
      ) : categories.data?.custom.length ? (
        categories.data.custom.map((category) => (
          <Card key={category.id}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Txt variant="title">{category.label}</Txt>
              <Button label="Supprimer" variant="ghost" compact onPress={() => void remove(category)} icon={<Trash2 size={15} color={colors.danger} />} />
            </Row>
          </Card>
        ))
      ) : (
        <EmptyState
          title="Aucune catégorie personnalisée"
          message="Créez-en une pour classer les pièces qui n’entrent dans aucune catégorie de base."
          icon={<Tag size={24} color={colors.accent} />}
        />
      )}

      <SectionTitle>Catégories de base</SectionTitle>
      <Card style={{ gap: 10 }}>
        {categories.data?.system.map((category, idx) => (
          <View key={category.slug} style={{ gap: 10 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Txt variant="body">{category.label}</Txt>
              <Badge label={category.slot} />
            </Row>
            {idx < (categories.data?.system.length ?? 0) - 1 ? <Divider /> : null}
          </View>
        ))}
      </Card>
    </Screen>
  );
}
