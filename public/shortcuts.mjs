export const MODIFIERS = [
  { value: 'super', label: 'Super ($mod)', description: 'Super / Windows key; $mod means Super in this app.' },
  { value: 'ctrl', label: 'Ctrl', description: 'Control key' },
  { value: 'alt', label: 'Alt', description: 'Alt key' },
  { value: 'shift', label: 'Shift', description: 'Shift key' },
];

const invalid = () => new Error('Use key names joined with +, for example $mod+ret or ctrl+alt+t.');

// Shared by the editor and host: aliases cannot bypass the keysym-only grammar.
export function normalizeShortcut(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 150) throw invalid();
  const parts = value.trim().split('+').map(part => part === '$mod' ? 'super' : part === 'ret' ? 'Return' : part);
  const normalized = parts.join('+');
  if (!/^[A-Za-z0-9_]+(?:\+[A-Za-z0-9_]+)*$/.test(normalized) || normalized.length > 150) throw invalid();
  return normalized;
}

export function toggleModifier(value, modifier) {
  if (!MODIFIERS.some(item => item.value === modifier)) throw new Error('Unknown modifier.');
  const parts = value.trim() ? normalizeShortcut(value).split('+') : [];
  const existing = parts.findIndex(part => part.toLowerCase() === modifier);
  if (existing >= 0) parts.splice(existing, 1);
  else {
    const key = parts.findIndex(part => !MODIFIERS.some(item => item.value === part.toLowerCase()));
    parts.splice(key < 0 ? parts.length : key, 0, modifier);
  }
  return parts.join('+');
}
