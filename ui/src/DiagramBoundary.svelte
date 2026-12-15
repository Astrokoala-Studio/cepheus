<script>
  let { data } = $props();
</script>

<div class="boundary" class:security={data.kind === 'security'} class:dim={data.dimmed}
  style:width={`${data.width}px`} style:height={`${data.height}px`}>
  <span class="frame" aria-hidden="true"></span>
  <span class="label">{data.label}</span>
</div>

<style>
  .boundary{position:relative;pointer-events:none;transition:opacity .18s ease}
  .frame{position:absolute;inset:0;border:1px dashed var(--cp-line-strong);border-radius:12px;background:color-mix(in srgb,var(--cp-panel) 26%,transparent)}
  .boundary.security .frame{border-color:color-mix(in srgb,var(--cp-danger) 52%,var(--cp-line));background:color-mix(in srgb,var(--cp-danger) 5%,transparent)}
  .label{position:absolute;left:13px;top:0;transform:translateY(-50%);max-width:calc(100% - 26px);padding:0 6px;background:var(--cp-bg);color:var(--cp-muted);font-size:10px;font-weight:600;letter-spacing:.06em;line-height:1.7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .boundary.security .label{color:var(--cp-danger-ink)}
  .dim{opacity:.35}
</style>