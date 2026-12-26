export const CARD_CSS = `
.dln-root {
  --ln-bg: var(--dsw-alias-bg-layer-1, #ffffff);
  --ln-bg-2: var(--dsw-alias-bg-layer-2, #f6f7f9);
  --ln-bg-hover: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.08));
  --ln-line: var(--dsw-alias-border-l2, rgba(128,128,128,0.22));
  --ln-line-strong: var(--dsw-alias-border-l3, rgba(128,128,128,0.36));
  --ln-text: var(--dsw-alias-label-primary, #1f2430);
  --ln-muted: var(--dsw-alias-label-secondary, #666f80);
  --ln-faint: var(--dsw-alias-label-tertiary, #8b93a1);
  --ln-accent: var(--dsw-alias-brand-primary, #3d5afe);
  --ln-ok: var(--dsw-alias-state-success-primary, #16a34a);
  --ln-warn: var(--dsw-alias-state-warning-primary, #d97706);
  --ln-err: var(--dsw-alias-state-error-primary, #dc2626);
  color: var(--ln-text);
  font: 13px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
  padding: 4px 0 32px;
}
.dln-header { display: flex; align-items: center; gap: 14px; margin-bottom: 6px; }
.dln-logo { width: 40px; height: 40px; border-radius: 11px; flex: none; }
.dln-title { margin: 0; font-size: 20px; font-weight: 650; }
.dln-sub { margin: 2px 0 0; color: var(--ln-muted); font-size: 12.5px; }
.dln-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 16px 0 14px; flex-wrap: wrap; }
.dln-tabs { display: inline-flex; gap: 4px; padding: 3px; border-radius: 9px; background: var(--ln-bg-2); border: 1px solid var(--ln-line); }
.dln-tab { border: 0; background: transparent; color: var(--ln-muted); padding: 5px 13px; border-radius: 7px; font-size: 12.5px; cursor: pointer; }
.dln-tab-active { background: var(--ln-bg); color: var(--ln-text); font-weight: 600; box-shadow: 0 1px 3px rgba(0,0,0,0.08); }
.dln-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.dln-btn { border: 1px solid var(--ln-line); background: var(--ln-bg); color: var(--ln-text); border-radius: 7px; padding: 5px 12px; font-size: 12.5px; cursor: pointer; transition: background .12s; }
.dln-btn:hover:not(:disabled) { background: var(--ln-bg-hover); }
.dln-btn:disabled { opacity: .5; cursor: default; }
.dln-btn-primary { background: var(--ln-accent); border-color: var(--ln-accent); color: #fff; font-weight: 550; }
.dln-btn-primary:hover:not(:disabled) { background: var(--ln-accent); filter: brightness(1.08); }
.dln-btn-sm { padding: 2px 9px; font-size: 12px; }
.dln-btn-danger { color: var(--ln-err); }
.dln-card { border: 1px solid var(--ln-line); border-radius: 11px; background: var(--ln-bg); margin-bottom: 14px; overflow: hidden; }
.dln-card-head { display: flex; align-items: center; justify-content: space-between; padding: 12px 15px; border-bottom: 1px solid var(--ln-line); gap: 10px; }
.dln-card-title { font-weight: 600; font-size: 13.5px; }
.dln-badge { display: inline-flex; align-items: center; padding: 1px 8px; border-radius: 999px; font-size: 11px; background: var(--ln-bg-2); color: var(--ln-muted); border: 1px solid var(--ln-line); }
.dln-badge-ok { color: var(--ln-ok); border-color: color-mix(in srgb, var(--ln-ok) 35%, transparent); background: color-mix(in srgb, var(--ln-ok) 9%, transparent); }
.dln-badge-warn { color: var(--ln-warn); }
.dln-card-body { padding: 14px 15px; }
.dln-muted { color: var(--ln-muted); font-size: 12px; }
.dln-faint { color: var(--ln-faint); font-size: 11.5px; }
.dln-mono { font-family: var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 12px; }
.dln-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 15px; border-bottom: 1px solid var(--ln-line); }
.dln-row:last-child { border-bottom: 0; }
.dln-row-left { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.dln-row-right { display: flex; align-items: center; gap: 6px; flex-shrink: 0; flex-wrap: wrap; }
.dln-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--ln-ok); margin-right: 6px; }
.dln-dot-off { background: var(--ln-faint); }
.dln-dot-err { background: var(--ln-err); }
.dln-tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin: 10px 0 4px; }
.dln-tile { padding: 10px 12px; border-radius: 9px; background: var(--ln-bg-2); border: 1px solid var(--ln-line); }
.dln-tile-label { font-size: 11.5px; color: var(--ln-muted); }
.dln-tile-value { font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; margin-top: 2px; }
.dln-switch-line { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 9px 0; }
.dln-switch { position: relative; width: 34px; height: 20px; border-radius: 999px; border: 0; background: var(--ln-line-strong); cursor: pointer; flex: none; margin-top: 2px; transition: background .15s; }
.dln-switch::after { content: ''; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: transform .15s; box-shadow: 0 1px 2px rgba(0,0,0,0.25); }
.dln-switch-on { background: var(--ln-accent); }
.dln-switch-on::after { transform: translateX(14px); }
.dln-input, .dln-textarea, .dln-select { width: 100%; box-sizing: border-box; border: 1px solid var(--ln-line); border-radius: 8px; background: var(--ln-bg-2); color: var(--ln-text); padding: 7px 10px; font-size: 12.5px; outline: none; }
.dln-input:focus, .dln-textarea:focus { border-color: var(--ln-accent); }
.dln-textarea { resize: vertical; min-height: 76px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
.dln-field-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-top: 8px; }
.dln-alert { padding: 10px 12px; border-radius: 8px; margin-bottom: 12px; font-size: 12.5px; border: 1px solid var(--ln-line); background: var(--ln-bg-2); }
.dln-alert-warn { border-color: color-mix(in srgb, var(--ln-warn) 40%, transparent); background: color-mix(in srgb, var(--ln-warn) 8%, transparent); }
.dln-alert-err { border-color: color-mix(in srgb, var(--ln-err) 40%, transparent); color: var(--ln-err); }
.dln-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.dln-table th { text-align: left; font-weight: 500; color: var(--ln-muted); padding: 8px 15px; border-bottom: 1px solid var(--ln-line); font-size: 11.5px; }
.dln-table td { padding: 8px 15px; border-bottom: 1px solid var(--ln-line); vertical-align: middle; }
.dln-table tr:last-child td { border-bottom: 0; }
.dln-pill { display: inline-block; padding: 0 7px; border-radius: 5px; background: color-mix(in srgb, var(--ln-accent) 10%, transparent); color: var(--ln-accent); font-size: 11px; margin-right: 4px; }
.dln-codebox { display: flex; align-items: center; gap: 8px; background: var(--ln-bg-2); border: 1px solid var(--ln-line); border-radius: 8px; padding: 8px 10px; margin-top: 8px; }
.dln-codebox code { flex: 1; overflow-x: auto; white-space: nowrap; font-size: 11.5px; }
.dln-kv { display: grid; grid-template-columns: 130px 1fr; gap: 6px 12px; font-size: 12.5px; }
.dln-kv dt { color: var(--ln-muted); }
.dln-kv dd { margin: 0; word-break: break-all; }
`
