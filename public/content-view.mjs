export function contentPresentation(content, result) {
  if (!content || content.type !== 'command') return undefined;
  const showIcon = content.showIcon !== false;
  const iconPosition = showIcon ? (content.iconPosition === 'beside' ? 'beside' : 'above') : 'text-only';
  const fontPreset = ['large', 'extra-large'].includes(content.fontSize) ? content.fontSize : 'default';
  if (!result) return { command: true, showIcon, iconPosition, fontPreset, state: 'loading', text: 'Loading…' };
  if (!result.available) return { command: true, showIcon, iconPosition, fontPreset, state: 'error', text: 'Command content is unavailable.' };
  if (!result.text) return { command: true, showIcon, iconPosition, fontPreset, state: 'empty', text: 'No output' };
  return { command: true, showIcon, iconPosition, fontPreset, state: 'ready', text: String(result.text) };
}
