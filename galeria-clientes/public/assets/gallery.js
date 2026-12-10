(() => {
  const slug = location.pathname.split('/').filter(Boolean)[1];
  const api = (p) => `/api/g/${slug}${p}`;
  const $ = (id) => document.getElementById(id);
  const HEART = '<svg viewBox="0 0 24 24"><path d="M12 20.5s-7.5-4.6-9.3-9.4C1.5 7.6 3.9 4 7.4 4c2 0 3.6 1.1 4.6 2.7C13 5.1 14.6 4 16.6 4c3.5 0 5.9 3.6 4.7 7.1-1.8 4.8-9.3 9.4-9.3 9.4z"/></svg>';
  const DL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 4v12m0 0l-5-5m5 5l5-5M5 20h14"/></svg>';

  let G = null;
  let favs = new Set();
  let view = 'all';
  let visible = [];
  let current = -1;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (msg) => {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.remove('show'), 2600);
  };
  const fmtDate = (d) => {
    if (!d) return '';
    const dt = new Date(d + 'T12:00:00');
    return isNaN(dt) ? '' : dt.toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' });
  };
  const original = (p) => api(`/photos/${p.id}/original`);

  async function load() {
    const r = await fetch(api(''));
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      $('noticeText').textContent = data.error || 'No encontramos esta galería.';
      $('notice').hidden = false;
      return;
    }
    document.querySelectorAll('[data-studio]').forEach((el) => (el.textContent = data.studio));
    document.title = `${data.title} · ${data.studio}`;
    if (data.locked) {
      $('gateTitle').textContent = data.title;
      if (data.client) $('gateClient').textContent = `Galería privada de ${data.client}`;
      $('gate').hidden = false;
      $('gatePass').focus();
      return;
    }
    $('gate').hidden = true;
    G = data;
    favs = new Set(G.favorites);
    render();
  }

  $('gateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('gateError').textContent = '';
    const r = await fetch(api('/unlock'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: $('gatePass').value }),
    });
    if (r.ok) return load();
    const d = await r.json().catch(() => ({}));
    $('gateError').textContent = d.error || 'No se pudo entrar';
  });

  function render() {
    $('app').hidden = false;
    $('title').textContent = G.title;
    $('barTitle').textContent = G.title;
    $('meta').textContent = [G.client, fmtDate(G.eventDate)].filter(Boolean).join('  ·  ');
    const cover = G.photos.find((p) => p.id === G.coverId && p.previewable) || G.photos.find((p) => p.previewable);
    if (cover) $('heroImg').style.backgroundImage = `url(${api(`/photos/${cover.id}/preview`)})`;
    document.querySelectorAll('.dl-only').forEach((el) => (el.hidden = !G.allowDownload));
    renderGrid();
  }

  function updateCounts() {
    $('countAll').textContent = G.photos.length;
    $('countFav').textContent = favs.size;
    if (view === 'fav') {
      $('zipLabel').textContent = 'Descargar favoritas';
      $('zipBtn').href = api('/download.zip?set=favorites');
      $('zipBtn').classList.toggle('disabled', !favs.size);
    } else {
      $('zipLabel').textContent = 'Descargar todo';
      $('zipBtn').href = api('/download.zip');
    }
  }

  function renderGrid() {
    visible = view === 'fav' ? G.photos.filter((p) => favs.has(p.id)) : G.photos;
    $('emptyFav').hidden = !(view === 'fav' && !visible.length);
    const grid = $('grid');
    grid.innerHTML = visible
      .map((p, i) => {
        const r = p.width && p.height ? (p.width / p.height).toFixed(4) : 1.5;
        const media = p.previewable
          ? `<img src="${api(`/photos/${p.id}/thumb`)}" alt="${esc(p.name)}" loading="lazy" onload="this.classList.add('loaded')">`
          : `<div class="noprev">${esc(p.name)}<br>(sin vista previa)</div>`;
        return `<figure class="item ${favs.has(p.id) ? 'fav' : ''}" data-i="${i}" data-id="${p.id}" style="--r:${r}">
          ${media}
          <div class="item-tools">
            ${G.allowDownload ? `<a class="icon-btn dl" href="${original(p)}" title="Descargar original" download>${DL}</a>` : ''}
            <button class="icon-btn heart ${favs.has(p.id) ? 'on' : ''}" title="Favorita">${HEART}</button>
          </div>
        </figure>`;
      })
      .join('');
    updateCounts();
  }

  async function toggleFav(id, btn) {
    const value = !favs.has(id);
    value ? favs.add(id) : favs.delete(id);
    if (btn) {
      btn.classList.toggle('on', value);
      btn.classList.remove('pop');
      void btn.offsetWidth;
      btn.classList.add('pop');
    }
    const fig = document.querySelector(`.item[data-id="${id}"]`);
    if (fig) {
      fig.classList.toggle('fav', value);
      fig.querySelector('.heart').classList.toggle('on', value);
    }
    updateCounts();
    const r = await fetch(api('/favorites'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ photoId: id, value }),
    });
    if (!r.ok) {
      toast('No se pudo guardar. Revisa tu conexión.');
      value ? favs.delete(id) : favs.add(id);
      renderGrid();
    }
  }

  $('grid').addEventListener('click', (e) => {
    const fig = e.target.closest('.item');
    if (!fig) return;
    const heart = e.target.closest('.heart');
    if (heart) return toggleFav(fig.dataset.id, heart);
    if (e.target.closest('.dl')) return toast('Descargando original…');
    openLb(Number(fig.dataset.i));
  });

  document.querySelectorAll('.tab').forEach((t) =>
    t.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
      view = t.dataset.view;
      renderGrid();
    })
  );

  $('zipBtn').addEventListener('click', (e) => {
    if (view === 'fav' && !favs.size) {
      e.preventDefault();
      return toast('Marca primero tus favoritas');
    }
    toast('Preparando descarga en calidad original…');
  });

  // ---------- Visor ----------
  function openLb(i) {
    current = i;
    $('lb').hidden = false;
    document.body.style.overflow = 'hidden';
    showLb();
  }
  function closeLb() {
    $('lb').hidden = true;
    document.body.style.overflow = '';
    $('lbImg').removeAttribute('src');
  }
  function showLb() {
    const p = visible[current];
    if (!p) return closeLb();
    $('lbImg').src = p.previewable ? api(`/photos/${p.id}/preview`) : '';
    $('lbImg').alt = p.name;
    $('lbCount').textContent = `${current + 1} / ${visible.length}`;
    $('lbName').textContent = p.name;
    $('lbFav').classList.toggle('on', favs.has(p.id));
    $('lbDl').href = original(p);
    $('lbDl').setAttribute('download', '');
    // precarga la siguiente
    const n = visible[current + 1];
    if (n && n.previewable) new Image().src = api(`/photos/${n.id}/preview`);
  }
  const step = (d) => {
    current = (current + d + visible.length) % visible.length;
    showLb();
  };
  $('lbPrev').onclick = () => step(-1);
  $('lbNext').onclick = () => step(1);
  $('lbClose').onclick = closeLb;
  $('lbFav').onclick = () => toggleFav(visible[current].id, $('lbFav'));
  $('lbDl').addEventListener('click', () => toast('Descargando original…'));
  document.addEventListener('keydown', (e) => {
    if ($('lb').hidden) return;
    if (e.key === 'Escape') closeLb();
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === 'ArrowRight') step(1);
    if (e.key.toLowerCase() === 'f') $('lbFav').click();
  });
  // deslizar en el móvil
  let sx = null;
  $('lb').addEventListener('touchstart', (e) => (sx = e.touches[0].clientX), { passive: true });
  $('lb').addEventListener('touchend', (e) => {
    if (sx === null) return;
    const dx = e.changedTouches[0].clientX - sx;
    if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1);
    sx = null;
  });

  // ---------- Enviar selección ----------
  $('submitBtn').addEventListener('click', () => {
    if (!favs.size) return toast('Marca con ♥ las fotos que elijas y luego envía tu selección');
    $('submitInfo').textContent = `Vas a enviar ${favs.size} foto${favs.size === 1 ? '' : 's'} marcada${favs.size === 1 ? '' : 's'} como favoritas. Podrás seguir cambiándolas después.`;
    $('submitDlg').showModal();
  });
  $('submitDlg').addEventListener('close', async () => {
    if ($('submitDlg').returnValue !== 'ok') return;
    const r = await fetch(api('/submit'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: $('subName').value, note: $('subNote').value }),
    });
    toast(r.ok ? '¡Selección enviada! Gracias.' : 'No se pudo enviar. Intenta de nuevo.');
  });

  load();
})();
