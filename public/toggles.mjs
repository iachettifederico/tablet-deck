// Labels are presentation only; process output stays lowercase on/off.
export function toggleView(state, { online = true, busy = false, onLabel = 'On', offLabel = 'Off' } = {}) {
  const known = online && !busy && state?.available === true && typeof state.on === 'boolean';
  return {
    known, on: known ? state.on : null,
    state: known ? (state.on ? 'on' : 'off') : 'unknown',
    label: !online ? 'Offline' : busy ? 'Updating…' : known ? (state.on ? onLabel : offLabel) : 'Unavailable',
  };
}

// The original icon is the On/default icon, including when state is unknown.
export function toggleIcon(button, view) {
  return view.known && view.on === false ? button.offIconSvg || button.iconSvg : button.iconSvg;
}

// Optional editable example, not a special target in the generic control model.
export const MICROPHONE_EXAMPLE = {
  stateCommand: { executable: 'sh', args: ['-c', `volume=$(LC_ALL=C wpctl get-volume @DEFAULT_AUDIO_SOURCE@) || exit 2
printf '%s\\n' "$volume" | awk '
/^Volume: [0-9]+([.][0-9]+)? \\[MUTED\\]$/ { print "off"; valid=1; exit }
/^Volume: [0-9]+([.][0-9]+)?$/ { print "on"; valid=1; exit }
END { if (!valid) exit 2 }
'`] },
  commands: [
    { executable: 'wpctl', args: ['set-mute', '@DEFAULT_AUDIO_SOURCE@', '0'] },
    { executable: 'wpctl', args: ['set-mute', '@DEFAULT_AUDIO_SOURCE@', '1'] },
  ],
};
