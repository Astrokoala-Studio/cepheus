import{A as h,E as x,G as e,M as p,Q as s,S as u,T as y,W as m,f as i,o as b,p as $,q as a,x as n,z as g}from"./shared-TRF65MRC.js";var B=`:host {
  --paper:#f6f7f4; --surface:#fff; --ink:#1d2f35; --muted:#56686b; --rule:#d7dfdc;
  --signal:#167064; --wash:#e4efea; --mono:"IBM Plex Mono",ui-monospace,SFMono-Regular,monospace;
  --serif:"Noto Serif CJK SC","Songti SC",Georgia,serif;
  font-family:Inter,"Noto Sans CJK SC","Microsoft YaHei",system-ui,sans-serif;color:var(--ink);
}
.work {min-height:100%;padding:clamp(18px,2.8cqw,44px) max(clamp(14px,3.6cqw,56px),calc((100% - 1536px)/2));background:var(--paper);color:var(--ink);line-height:1.5}
.work h2,.work h3,.work h4,.work p,.work figure,.work dl {margin:0}
.work h2,.work h3,.work h4{color:inherit}
.work button,.work input,.work select {font:inherit;color:inherit}
.work button {cursor:pointer}
.work button:focus-visible,.work input:focus-visible,.work select:focus-visible,.work [tabindex]:focus-visible {outline:2px solid var(--signal);outline-offset:2px}
.work button:disabled{cursor:default;opacity:.48}
.work-heading,.panel-bar,.heading-tools,.segmented,.key-label {display:flex;align-items:center}
.work-heading {justify-content:space-between;gap:18px;flex-wrap:wrap;margin-bottom:clamp(18px,2.4cqw,34px)}
.heading-copy{min-width:0;flex:1 1 340px}
.work-heading h2 {font-size:clamp(25px,3.2cqw,46px);font-weight:650;letter-spacing:-.045em;line-height:1.18;overflow-wrap:anywhere}
.work-heading p {color:var(--muted);line-height:1.7;margin-top:8px;font-size:13px;max-width:76ch}
.heading-tools,.key-label {gap:8px;flex-wrap:wrap}
.segmented {display:inline-flex;gap:2px;border:1px solid var(--rule);border-radius:6px;padding:3px;background:var(--surface);flex-wrap:wrap}
.segmented button,.quiet {border:0;padding:5px 12px;border-radius:4px;font-size:12px;line-height:1.55;background:transparent;white-space:nowrap}
.segmented button[aria-pressed=true] {background:var(--ink);color:#fff}
.segmented button:hover:not([aria-pressed=true]),.quiet:hover {background:var(--wash)}
.work select,.work input[type=search],.quiet {border:1px solid var(--rule);background:var(--surface);border-radius:5px;padding:6px 10px;font-size:12px;min-width:0;max-width:100%}
.work select {cursor:pointer}
.panel-bar {gap:10px 18px;justify-content:space-between;flex-wrap:wrap;padding:12px 16px;border-bottom:1px solid var(--rule);font-size:12px}
.panel-bar h3 {font-size:14px;font-weight:650}
.work .meta,.work .footnote {font-size:12px;color:var(--muted);line-height:1.6}
.work .footnote{margin-top:12px}
.work .empty {padding:28px 16px;text-align:center;font-size:13px;color:var(--muted)}
.work .num {font-family:var(--mono);font-variant-numeric:tabular-nums}
.work .facts {min-width:0}
.work .facts h3 {font-size:20px;font-weight:650;margin:0 0 5px;overflow-wrap:anywhere}
.work .facts p {font-size:13px;line-height:1.7;color:var(--muted);white-space:pre-line;overflow-wrap:anywhere}
.work .fields{display:grid;grid-template-columns:auto 1fr;gap:5px 16px;margin-top:12px;font-size:12px}
.work dt{color:var(--muted)}.work dd{margin:0;overflow-wrap:anywhere}
.work .facts a {color:var(--signal);font-size:12px;margin-right:12px}
@container(max-width:620px){.work-heading{align-items:flex-start;gap:12px}.heading-copy{flex-basis:100%}.panel-bar{padding:10px 12px}.work-heading p{margin-top:5px}}
`;var H=p("<p> </p>"),I=p('<div class="heading-tools"><!></div>'),J=p('<div class="work-heading"><div class="heading-copy"><h2> </h2> <!></div> <!></div>');function K(_,o){b(o,!0);let d=a(()=>o.view.props.options??{}),v=a(()=>o.view.props.scene),l=a(()=>(e(v)?.views?.length??1)===1?e(v)?.presentation??{}:{});var f=J(),c=n(f),k=n(c),z=g(k,!0),q=h(k,2);{var S=r=>{var t=H(),w=g(t,!0);x(()=>u(w,e(d).purpose||e(l).purpose)),s(r,t)};m(q,r=>{(e(d).purpose||e(l).purpose)&&r(S)})}i(c);var C=h(c,2);{var M=r=>{var t=I(),w=n(t);y(w,()=>o.children),i(t),s(r,t)};m(C,r=>{o.children&&r(M)})}i(f),x(()=>u(z,e(d).title||e(l).title||o.fallback)),s(_,f),$()}export{K as a,B as b};
