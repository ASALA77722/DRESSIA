import { useCallback } from 'react';
import { useApiQuery } from '../api/hooks';
import type { CategoryDef, CustomCategory } from '../api/types';

/** Libellé lisible d'une catégorie (système ou personnalisée) à partir de son slug. */
export function useCategoryLabel(): (slug: string) => string {
  const categories = useApiQuery<{ system: CategoryDef[]; custom: CustomCategory[] }>(['wardrobe', 'categories'], '/wardrobe/categories');
  return useCallback(
    (slug: string) =>
      categories.data?.system.find((c) => c.slug === slug)?.label ??
      categories.data?.custom.find((c) => c.slug === slug)?.label ??
      slug,
    [categories.data]
  );
}
