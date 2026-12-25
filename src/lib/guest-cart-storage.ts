import type { MenuItem } from '../types';

export type GuestCartOption = { groupName: string; choiceName: string };
export type GuestCartLine = { key: string; item: Omit<MenuItem, 'tenantId'>; quantity: number; options: GuestCartOption[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMenuItemSnapshot(value: unknown): value is Omit<MenuItem, 'tenantId'> {
  if (!isRecord(value) || typeof value.id !== 'string' || !value.id || typeof value.categoryId !== 'string' ||
      typeof value.name !== 'string' || !value.name.trim() || typeof value.description !== 'string' ||
      !Number.isSafeInteger(value.priceMinor) || Number(value.priceMinor) < 0 ||
      !['VEG', 'NON_VEG', 'VEGAN'].includes(String(value.dietaryType)) || typeof value.isAvailable !== 'boolean') return false;
  for (const field of ['tags', 'ingredients', 'allergens'] as const) {
    if (value[field] !== undefined && (!Array.isArray(value[field]) || !value[field].every((entry) => typeof entry === 'string'))) return false;
  }
  if (value.imageUrl !== undefined && typeof value.imageUrl !== 'string') return false;
  if (value.portionSize !== undefined && typeof value.portionSize !== 'string') return false;
  if (value.isPopular !== undefined && typeof value.isPopular !== 'boolean') return false;
  if (value.isRecommended !== undefined && typeof value.isRecommended !== 'boolean') return false;
  if (value.spiceLevel !== undefined && ![0, 1, 2, 3].includes(Number(value.spiceLevel))) return false;
  if (value.optionGroups !== undefined && (!Array.isArray(value.optionGroups) || !value.optionGroups.every((group) =>
    isRecord(group) && typeof group.name === 'string' && typeof group.required === 'boolean' && Array.isArray(group.choices) &&
    group.choices.every((choice) => isRecord(choice) && typeof choice.name === 'string' && Number.isSafeInteger(choice.priceMinor) && Number(choice.priceMinor) >= 0)))) return false;
  return true;
}

function isGuestCartLine(value: unknown): value is GuestCartLine {
  if (!isRecord(value) || !isMenuItemSnapshot(value.item) ||
      !Number.isSafeInteger(value.quantity) || Number(value.quantity) < 1 || Number(value.quantity) > 99 ||
      !Array.isArray(value.options) || !value.options.every((option) => isRecord(option) && typeof option.groupName === 'string' && typeof option.choiceName === 'string')) return false;
  const groups = value.item.optionGroups || [];
  const selectedGroups = new Set<string>();
  for (const option of value.options) {
    if (selectedGroups.has(option.groupName)) return false;
    selectedGroups.add(option.groupName);
    const group = groups.find((candidate) => candidate.name === option.groupName);
    if (!group?.choices.some((choice) => choice.name === option.choiceName)) return false;
  }
  return groups.every((group) => !group.required || selectedGroups.has(group.name));
}

export function parseGuestCartSnapshot(raw: string | null): GuestCartLine[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isGuestCartLine).slice(0, 100).map((line) => {
      const options = line.options.map(({ groupName, choiceName }) => ({ groupName, choiceName }));
      const optionKey = options.map((option) => `${option.groupName}=${option.choiceName}`).sort().join('|');
      return { key: `${line.item.id}:${optionKey}`, item: line.item, quantity: line.quantity, options };
    });
  } catch {
    return [];
  }
}
