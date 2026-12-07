var r=`:host {\r
  --mono:"IBM Plex Mono",ui-monospace,SFMono-Regular,monospace;\r
  --serif:"Noto Serif CJK SC","Songti SC",Georgia,serif;\r
  font-family:Inter,"Noto Sans CJK SC","Microsoft YaHei",system-ui,sans-serif;color:var(--cp-fg);\r
}\r
.work {min-height:100%;padding:clamp(18px,2.8cqw,44px) max(clamp(14px,3.6cqw,56px),calc((100% - 1536px)/2));background:var(--cp-bg);color:var(--cp-fg);line-height:1.5}\r
.work h2,.work h3,.work h4,.work p,.work figure,.work dl {margin:0}\r
.work h2,.work h3,.work h4{color:inherit}\r
.work button,.work input,.work select {font:inherit;color:inherit}\r
.work button {cursor:pointer}\r
.work button:focus-visible,.work input:focus-visible,.work select:focus-visible,.work [tabindex]:focus-visible {outline:2px solid var(--cp-accent-ink);outline-offset:2px}\r
.work button:disabled{cursor:default;opacity:.48}\r
.work-heading,.panel-bar,.heading-tools,.segmented,.key-label {display:flex;align-items:center}\r
.work-heading {justify-content:space-between;gap:18px;flex-wrap:wrap;margin-bottom:clamp(18px,2.4cqw,34px)}\r
.heading-copy{min-width:0;flex:1 1 340px}\r
.work-heading h2 {font-size:clamp(25px,3.2cqw,46px);font-weight:650;letter-spacing:-.045em;line-height:1.18;overflow-wrap:anywhere}\r
.work-heading p {color:var(--cp-muted);line-height:1.7;margin-top:8px;font-size:13px;max-width:76ch}\r
.heading-tools,.key-label {gap:8px;flex-wrap:wrap}\r
.segmented {display:inline-flex;gap:2px;border:1px solid var(--cp-line);border-radius:6px;padding:3px;background:var(--cp-surface);flex-wrap:wrap}\r
.segmented button,.quiet {border:0;padding:5px 12px;border-radius:4px;font-size:12px;line-height:1.55;background:transparent;white-space:nowrap}\r
.segmented button[aria-pressed=true] {background:var(--cp-accent);color:var(--cp-on-accent)}\r
.segmented button:hover:not([aria-pressed=true]),.quiet:hover {background:var(--cp-selected)}\r
.work select,.work input[type=search],.quiet {border:1px solid var(--cp-line);background:var(--cp-surface);border-radius:5px;padding:6px 10px;font-size:12px;min-width:0;max-width:100%}\r
.work select {cursor:pointer}\r
.panel-bar {gap:10px 18px;justify-content:space-between;flex-wrap:wrap;padding:12px 16px;border-bottom:1px solid var(--cp-line);font-size:12px}\r
.panel-bar h3 {font-size:14px;font-weight:650}\r
.work .meta,.work .footnote {font-size:12px;color:var(--cp-muted);line-height:1.6}\r
.work .footnote{margin-top:12px}\r
.work .empty {padding:28px 16px;text-align:center;font-size:13px;color:var(--cp-muted)}\r
.work .num {font-family:var(--mono);font-variant-numeric:tabular-nums}\r
.work .facts {min-width:0}\r
.work .facts h3 {font-size:20px;font-weight:650;margin:0 0 5px;overflow-wrap:anywhere}\r
.work .facts p {font-size:13px;line-height:1.7;color:var(--cp-muted);white-space:pre-line;overflow-wrap:anywhere}\r
.work .fields{display:grid;grid-template-columns:auto 1fr;gap:5px 16px;margin-top:12px;font-size:12px}\r
.work dt{color:var(--cp-muted)}.work dd{margin:0;overflow-wrap:anywhere}\r
.work .facts a {color:var(--cp-accent-ink);font-size:12px;margin-right:12px}\r
@container(max-width:620px){.work-heading{align-items:flex-start;gap:12px}.heading-copy{flex-basis:100%}.panel-bar{padding:10px 12px}.work-heading p{margin-top:5px}}\r
`;export{r as a};
