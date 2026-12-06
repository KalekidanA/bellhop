export const css = `:host{all:initial}
*{box-sizing:border-box;font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;margin:0}
[hidden]{display:none!important}
.w{--c:#D9572B;position:fixed;right:20px;bottom:20px;z-index:2147483000;display:flex;flex-direction:column;align-items:flex-end;gap:12px;color:#1F1B16}
.w.inline{position:absolute}
.l{position:relative;width:56px;height:56px;border-radius:50%;border:0;background:var(--c);color:#fff;cursor:pointer;display:grid;place-items:center;box-shadow:0 4px 14px rgba(31,27,22,.2)}
.l:focus-visible,button:focus-visible{outline:2px solid #1F1B16;outline-offset:2px}
.dot{position:absolute;top:2px;right:2px;width:12px;height:12px;border-radius:50%;background:#E8A33D;border:2px solid #fff}
.p{width:min(370px,calc(100vw - 32px));height:min(560px,calc(100vh - 110px));background:#FAF7F2;border:1px solid #E5DFD6;border-radius:16px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 10px 32px rgba(31,27,22,.16)}
header{display:flex;align-items:center;gap:10px;padding:12px 14px;background:var(--c);color:#fff}
.av{width:32px;height:32px;border-radius:50%;overflow:hidden;background:rgba(255,255,255,.25);display:grid;place-items:center;font-weight:600;font-size:14px;flex:none}
.av img{width:100%;height:100%;object-fit:cover}
header b{flex:1;font-size:15px;font-weight:600}
header button{background:none;border:0;color:#fff;font-size:24px;line-height:1;cursor:pointer;padding:0 4px}
.m{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:8px;font-size:14px;line-height:1.45}
.b{max-width:85%;padding:9px 12px;border-radius:14px;white-space:pre-wrap;overflow-wrap:anywhere}
.b.v{align-self:flex-end;background:var(--c);color:#fff;border-bottom-right-radius:4px}
.b.a{align-self:flex-start;background:#fff;border:1px solid #E5DFD6;border-bottom-left-radius:4px}
.b.d>div:empty::after{content:"…";color:#8A8178}
.b.s{align-self:center;color:#8A8178;font-size:12.5px;text-align:center;padding:2px 8px}
.q{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end}
.q button{background:#fff;border:1px solid var(--c);color:var(--c);border-radius:999px;padding:6px 11px;font-size:13px;cursor:pointer;text-align:left}
.n{font-size:11px;color:#8A8178;margin-bottom:2px}
.b a{color:var(--c)}
sup a{text-decoration:none;font-weight:600;padding:0 1px}
.src{margin-top:6px;font-size:12px;display:flex;flex-direction:column;gap:2px;white-space:normal}
.t{font-size:12px;color:#8A8178;padding:0 16px 6px}
.h{align-self:center;background:none;border:1px solid #D8D1C7;border-radius:999px;padding:5px 12px;font-size:12.5px;color:#1F1B16;cursor:pointer;margin:0 auto 8px}
form{border-top:1px solid #E5DFD6;padding:10px;display:flex;flex-direction:column;gap:8px;background:#fff}
.off{font-size:12.5px}
input,textarea{width:100%;border:1px solid #D8D1C7;border-radius:10px;padding:9px 10px;font-size:14px;background:#fff;color:#1F1B16;resize:none}
input:focus,textarea:focus{outline:2px solid var(--c);outline-offset:-1px}
.row{display:flex;gap:8px;align-items:flex-end}
.send{border:0;border-radius:10px;background:var(--c);color:#fff;padding:9px 14px;font-size:14px;cursor:pointer}
.send:disabled,.h:disabled{opacity:.5;cursor:default}
.f{text-align:center;font-size:11px;padding:6px}
.f a{color:#8A8178;text-decoration:none}
.err{color:#B3401E;font-size:12px}
@media (max-width:480px){.w:not(.inline) .p{position:fixed;inset:0;width:auto;height:auto;border-radius:0}input,textarea{font-size:16px}}`;
