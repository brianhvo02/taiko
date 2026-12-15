import { SHORTCUTS } from './shortcuts';

/** The list of keyboard shortcuts, called up with "?" or from Options. (App.tsx closes it on Escape and "?".) */
export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <div className="scrim" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="dialog shortcuts" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title">
        <h2 id="shortcuts-title">Keyboard shortcuts</h2>
        <dl className="shortcut-list">
          {SHORTCUTS.map((row) => (
            <div className="shortcut" key={row.does}>
              <dt>{row.keys.map((key) => <kbd key={key}>{key}</kbd>)}</dt>
              <dd>{row.does}</dd>
            </div>
          ))}
        </dl>
        <div className="actions"><button className="plain-button" type="button" onClick={onClose}>Done</button></div>
      </div>
    </div>
  );
}
