export function preparationNote(value) {
  if (value == null) return '';
  if (typeof value !== 'string' || value.trim().length > 300) throw new Error('Item notes must be at most 300 characters');
  return value.trim();
}
