'use strict';
// Presentation-only detection. A hosted website cannot perform native system repairs.
(() => {
 const hint = document.getElementById('platform-hint');
 const ua = navigator.userAgent || '';
 const p = navigator.userAgentData?.platform || navigator.platform || '';
 const platform = /Mac|iPhone|iPad/i.test(p+ua) ? 'mac' : /Win/i.test(p+ua) ? 'win' : 'other';
 const message = platform === 'mac' ? 'macOS detected. Native Mac installer is not yet certified; the source preview is available for testing.'
   : platform === 'win' ? 'Windows detected. Native Windows installer is not yet certified; the source preview is available for testing.'
   : 'Platform not identified. Supported native release targets are Windows and macOS.';
 hint.textContent = message;
 if (platform === 'mac') document.getElementById('mac-card')?.classList.add('recommended');
 if (platform === 'win') document.getElementById('windows-card')?.classList.add('recommended');
})();

(() => {
 const btn=document.getElementById('quick-check-button');
 const output=document.getElementById('quick-results');
 if(!btn||!output)return;
 btn.addEventListener('click', async()=>{
   btn.disabled=true; output.hidden=false;
   const row=(title,status,detail)=>({title,status,detail});
   const rows=[
    row('Network interface',navigator.onLine?'available':'offline',navigator.onLine?'Browser reports a network connection. Zoom reachability is not proven.':'Browser currently reports offline.'),
    row('Secure page',window.isSecureContext?'available':'unavailable',window.isSecureContext?'This page uses a secure context.':'Use HTTPS to enable modern browser media APIs.'),
    row('Media device APIs',navigator.mediaDevices?.enumerateDevices?'available':'unavailable',navigator.mediaDevices?.enumerateDevices?'Camera and microphone discovery API exists. Devices and permissions are not tested.':'Browser does not expose the expected media-device API.')
   ];
   if(navigator.mediaDevices?.enumerateDevices){
     try {
      const list=await navigator.mediaDevices.enumerateDevices();
      rows.push(row('Camera/microphone inventory','informational',`${list.filter(x=>x.kind==='videoinput').length} video input(s) and ${list.filter(x=>x.kind==='audioinput').length} audio input(s) exposed by browser (may be hidden without permission).`));
     } catch { rows.push(row('Camera/microphone inventory','unavailable','Hardware inventory could not be inspected. No permission prompt was requested.')); }
   }
   output.replaceChildren(...rows.map(r=>{
     const div=document.createElement('div');div.className='quick-row';
     const title=document.createElement('strong');title.textContent=r.title;
     const state=document.createElement('span');state.textContent=r.status;
     const detail=document.createElement('p');detail.textContent=r.detail;
     div.append(title,state,detail);return div;
   }));
   btn.disabled=false;
 });
})();

// Official platform logos: shown next to the neutral icon only if the file exists in assets/brands/.
document.querySelectorAll('img[data-brand]').forEach(img => {
  img.addEventListener('load', () => { img.hidden = false; });
  // try .png, then .svg, otherwise keep only the neutral icon
  img.addEventListener('error', () => { if (img.src.endsWith('.png')) img.src = `./assets/brands/${img.dataset.brand}.svg`; else img.remove(); });
  img.src = `./assets/brands/${img.dataset.brand}.png`;
});

// Screenshot carousel: one slide at a time; arrows (shown on hover), dots, arrow keys and swipe. Wraps around at the ends.
(() => {
  const root = document.getElementById('preview-carousel'); if (!root) return;
  const track = root.querySelector('.car-track'), slides = [...track.children], dots = root.querySelector('.car-dots');
  let current = 0, settle = null;
  const index = () => current;
  const go = i => { current = (i + slides.length) % slides.length; track.scrollTo({ left: slides[current].offsetLeft - slides[0].offsetLeft, behavior: 'smooth' }); sync(); };
  slides.forEach((s, i) => {
    s.querySelectorAll('img').forEach(img => img.loading = 'eager');
    const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'tab');
    b.setAttribute('aria-label', `Screenshot ${i + 1} of ${slides.length}: ${s.querySelector('b')?.textContent || ''}`);
    b.addEventListener('click', () => go(i)); dots.append(b);
  });
  const sync = () => [...dots.children].forEach((d, i) => d.setAttribute('aria-selected', String(i === index())));
  // after a swipe or trackpad scroll settles, adopt the slide that is showing
  track.addEventListener('scroll', () => { clearTimeout(settle); settle = setTimeout(() => { current = Math.round(track.scrollLeft / Math.max(1, track.clientWidth)); sync(); }, 140); }, { passive: true });
  root.querySelector('.prev').addEventListener('click', () => go(index() - 1));
  root.querySelector('.next').addEventListener('click', () => go(index() + 1));
  root.addEventListener('keydown', e => { if (e.key === 'ArrowLeft') { e.preventDefault(); go(index() - 1); } if (e.key === 'ArrowRight') { e.preventDefault(); go(index() + 1); } });
  addEventListener('resize', () => track.scrollTo({ left: slides[current].offsetLeft - slides[0].offsetLeft }));
  sync();
})();
