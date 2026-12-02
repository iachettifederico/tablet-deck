const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const executable = value => typeof value === 'string' && value.length > 0 && value.length <= 512 && !value.includes('\0');
const argument = value => typeof value === 'string' && value.length <= 4096 && !value.includes('\0');

// Defaults are presentation behavior, not persisted fields: old records must stay unchanged.
export function normalizeSlotContent(value) {
  if (!plain(value) || value.type !== 'command' || !executable(value.executable) || !Array.isArray(value.args) || value.args.length > 64 || !value.args.every(argument) || !Number.isInteger(value.refreshSeconds) || value.refreshSeconds < 1 || value.refreshSeconds > 3600) throw new Error('Invalid slot content.');
  if (Object.hasOwn(value, 'showIcon') && typeof value.showIcon !== 'boolean') throw new Error('Invalid slot content.');
  if (Object.hasOwn(value, 'iconPosition') && !['above', 'beside'].includes(value.iconPosition)) throw new Error('Invalid slot content.');
  if (Object.hasOwn(value, 'fontSize') && !['default', 'large', 'extra-large'].includes(value.fontSize)) throw new Error('Invalid slot content.');
  return {
    type: 'command', executable: value.executable, args: [...value.args], refreshSeconds: value.refreshSeconds,
    ...(Object.hasOwn(value, 'showIcon') ? { showIcon: value.showIcon } : {}),
    ...(Object.hasOwn(value, 'iconPosition') ? { iconPosition: value.iconPosition } : {}),
    ...(Object.hasOwn(value, 'fontSize') ? { fontSize: value.fontSize } : {}),
  };
}
