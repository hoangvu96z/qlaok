import type { CartSelection, CatalogItem } from '@/types/qlaok';

/** Refresh selected choice snapshots only when their identity is unambiguous. */
export function refreshCartCatalog(cart: CartSelection[], items: CatalogItem[]): CartSelection[] {
  let changed = false;
  const next = cart.map((entry) => {
    const latest = items.find((item) => item.id === entry.item.id);
    if (!latest || latest === entry.item) return entry;
    changed = true;
    const selectedChoices = entry.selectedChoices.map((selected) => {
      const matches = (latest.options_json || []).flatMap((group) =>
        (!selected.group_id || selected.group_id === group.id)
          ? group.choices.filter((choice) => choice.id === selected.id).map((choice) => ({ ...choice, group_id: group.id }))
          : []
      );
      return matches.length === 1 ? matches[0] : selected;
    });
    return { ...entry, item: latest, selectedChoices };
  });
  return changed ? next : cart;
}
