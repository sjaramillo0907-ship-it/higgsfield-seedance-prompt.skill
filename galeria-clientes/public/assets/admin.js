(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const params = new URLSearchParams(location.search);
  const galleryId = params.get('g');
  let G = null; // galería abierta
  let filter = 'all';

  const toast = (msg) => {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.remove('show'), 2600);
  };
  const fmtSize = (b) => {
    if (!b) return '0 MB';
    if (b > 1e9) return (b / 1e9).toFixed(2) + ' GB';
    return (b / 1e6).toFixed(1) + ' MB';
  };
  const fmtDate = (d) => {
    if (!d) return '';
    const dt = new Date(d.length === 10 ? d + 'T12:00:00' : d);
    return isNaN(dt) ? '' : dt.toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' });
  };
  const link = (g) => `${location.origin}/g/${g.slug}`;
  const thumb = (g, p) => `/api/admin/galleries/${g.id}/photos/${p.id}/thumb`;
  const naturalSort = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

  async function http(method, url, body) {
    const r = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (r.status === 401) {
      showLogin();
      throw new Error('No autorizado');
    }
    if (!r.ok) throw new Error(data.error || 'Error');
    return data;
  }

  // ---------- Sesión ----------
  async function init() {
    const me = await fetch('/api/admin/me').then((r) => r.json());
    document.querySelectorAll('[data-studio]').forEach((el) => (el.textContent = me.studio));
    if (!me.admin) return showLogin();
    $('login').hidden = true;
    $('shell').hidden = false;
    galleryId ? openDetail() : openList();
  }
  function showLogin() {
    $('shell').hidden = true;
    $('login').hidden = false;
    $('loginPass').focus();
  }
  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('loginError').textContent = '';
    const r = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: $('loginPass').value }),
    });
    if (r.ok) return init();
    $('loginError').textContent = (await r.json().catch(() => ({}))).error || 'Error';
  });
  $('logoutBtn').onclick = async () => {
    await fetch('/api/admin/logout', { method: 'POST' });
    location.href = '/admin';
  };

  // ---------- Lista ----------
  async function openList() {
    $('listView').hidden = false;
    const list = await http('GET', '/api/admin/galleries');
    const totalPhotos = list.reduce((s, g) => s + g.photos.length, 0);
    const totalSize = list.reduce((s, g) => s + g.totalSize, 0);
    $('summary').textContent = `${list.length} galería${list.length === 1 ? '' : 's'} · ${totalPhotos} fotos · ${fmtSize(totalSize)}`;
    $('emptyList').hidden = list.length > 0;
    $('cards').innerHTML = list
      .map((g) => {
        const cover = g.photos.find((p) => p.id === g.coverId && p.previewable) || g.photos.find((p) => p.previewable);
        const expired = g.expiresAt && new Date(g.expiresAt + 'T23:59:59') < new Date();
        const badges = [
          g.submission ? `<span class="badge ok">✓ Selección recibida</span>` : '',
          g.favorites.length && !g.submission ? `<span class="badge">♥ ${g.favorites.length}</span>` : '',
          g.hasPassword ? `<span class="badge">🔒</span>` : '',
          expired ? `<span class="badge warn">Expirada</span>` : '',
        ].join('');
        return `<a class="card" href="/admin?g=${g.id}">
          <div class="card-cover ${cover ? '' : 'empty'}" ${cover ? `style="background-image:url(${thumb(g, cover)})"` : ''}>
            ${cover ? '' : 'Sin fotos aún'}<div class="badges">${badges}</div>
          </div>
          <h3>${esc(g.title)}</h3>
          <div class="muted">${[esc(g.client), fmtDate(g.eventDate), g.photos.length + ' fotos'].filter(Boolean).join(' · ')}</div>
        </a>`;
      })
      .join('');
  }

  // ---------- Crear / editar ----------
  const form = $('galForm');
  $('newBtn').onclick = () => openGalDialog(null);
  $('dSettings').onclick = () => openGalDialog(G);

  function openGalDialog(g) {
    form.reset();
    $('galError').textContent = '';
    $('galDlgTitle').textContent = g ? 'Ajustes de la galería' : 'Nueva galería';
    $('galSave').textContent = g ? 'Guardar' : 'Crear';
    $('deleteGal').hidden = !g;
    $('removePassRow').hidden = !(g && g.hasPassword);
    $('passHint').textContent = g && g.hasPassword ? '(ya tiene; escribe una para cambiarla)' : '';
    if (g) {
      form.title.value = g.title;
      form.client.value = g.client || '';
      form.eventDate.value = g.eventDate || '';
      form.expiresAt.value = g.expiresAt || '';
      form.allowDownload.checked = g.allowDownload;
    }
    $('galDlg').showModal();
  }

  $('galDlg').addEventListener('close', async () => {
    if ($('galDlg').returnValue !== 'ok') return;
    const body = {
      title: form.title.value,
      client: form.client.value,
      eventDate: form.eventDate.value,
      expiresAt: form.expiresAt.value,
      allowDownload: form.allowDownload.checked,
    };
    if (form.password.value) body.password = form.password.value;
    if (form.removePassword.checked) body.removePassword = true;
    try {
      if (G) {
        G = await http('PATCH', `/api/admin/galleries/${G.id}`, body);
        renderDetail();
        toast('Cambios guardados');
      } else {
        const g = await http('POST', '/api/admin/galleries', body);
        location.href = `/admin?g=${g.id}`;
      }
    } catch (e) {
      toast(e.message);
    }
  });

  $('deleteGal').onclick = async () => {
    if (!confirm(`¿Eliminar "${G.title}" y sus ${G.photos.length} fotos? Esta acción no se puede deshacer.`)) return;
    await http('DELETE', `/api/admin/galleries/${G.id}`);
    location.href = '/admin';
  };

  // ---------- Detalle ----------
  async function openDetail() {
    $('detailView').hidden = false;
    try {
      G = await http('GET', '/api/admin/galleries').then((l) => l.find((g) => g.id === galleryId));
    } catch (e) {
      return;
    }
    if (!G) return (location.href = '/admin');
    renderDetail();
  }

  function renderDetail() {
    document.title = `${G.title} · Panel`;
    $('dTitle').textContent = G.title;
    $('dMeta').textContent = [G.client, fmtDate(G.eventDate), G.expiresAt ? 'Disponible hasta ' + fmtDate(G.expiresAt) : '']
      .filter(Boolean)
      .join(' · ');
    $('dOpen').href = `/g/${G.slug}`;
    $('dShare').innerHTML = `<span>Enlace para tu cliente:</span> <code>${esc(link(G))}</code>
      ${G.hasPassword ? '<span class="muted">· protegido con contraseña</span>' : '<span class="muted">· sin contraseña (cualquiera con el enlace puede verla)</span>'}
      ${G.allowDownload ? '' : '<span class="muted">· descargas desactivadas</span>'}`;
    $('dStats').innerHTML = [
      [G.photos.length, 'Fotos'],
      [fmtSize(G.totalSize), 'Tamaño original'],
      [G.views, 'Visitas'],
      [G.downloads, 'Descargas'],
      [G.favorites.length, 'Elegidas ♥'],
    ]
      .map(([v, l]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`)
      .join('');
    const s = G.submission;
    $('dSubmission').hidden = !s;
    if (s) {
      $('dSubmission').innerHTML = `<strong>✓ Selección recibida</strong> — ${esc(s.name || 'El cliente')} envió ${s.count} foto${s.count === 1 ? '' : 's'} el ${new Date(s.submittedAt).toLocaleString('es')}.
        ${s.note ? `<blockquote>${esc(s.note)}</blockquote>` : ''}
        <div style="margin-top:10px"><button class="btn ghost sm" id="resetSel">Reiniciar selección</button></div>`;
      $('resetSel').onclick = async () => {
        if (!confirm('¿Borrar las favoritas y la selección enviada por el cliente?')) return;
        G = await http('PATCH', `/api/admin/galleries/${G.id}`, { resetSelection: true });
        renderDetail();
      };
    }
    $('dTxt').href = `/api/admin/galleries/${G.id}/selection.txt`;
    $('dZipFav').href = `/api/g/${G.slug}/download.zip?set=favorites`;
    $('dTxt').classList.toggle('disabled', !G.favorites.length);
    $('dZipFav').classList.toggle('disabled', !G.favorites.length);
    renderPhotos();
  }

  function renderPhotos() {
    $('tAll').textContent = G.photos.length;
    $('tFav').textContent = G.favorites.length;
    const favs = new Set(G.favorites);
    const coverId = G.coverId || (G.photos.find((p) => p.previewable) || {}).id;
    const list = filter === 'fav' ? G.photos.filter((p) => favs.has(p.id)) : G.photos;
    $('dPhotos').innerHTML = list
      .map(
        (p) => `<div class="ph" data-id="${p.id}">
          ${p.previewable ? `<img src="${thumb(G, p)}" loading="lazy" alt="">` : `<div class="noprev">${esc(p.name)}</div>`}
          ${favs.has(p.id) ? '<span class="fav">♥</span>' : ''}
          ${p.id === coverId ? '<span class="cover badge">Portada</span>' : ''}
          <div class="ph-tools">
            ${p.previewable && p.id !== coverId ? '<button class="mini" data-act="cover">Portada</button>' : ''}
            <button class="mini del" data-act="del">Borrar</button>
          </div>
          <div class="name">${esc(p.name)} · ${fmtSize(p.size)}</div>
        </div>`
      )
      .join('');
  }

  document.querySelectorAll('.tab').forEach((t) =>
    t.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
      filter = t.dataset.filter;
      renderPhotos();
    })
  );

  $('dPhotos').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const id = btn.closest('.ph').dataset.id;
    if (btn.dataset.act === 'del') {
      if (!confirm('¿Borrar esta foto?')) return;
      G = await http('DELETE', `/api/admin/galleries/${G.id}/photos/${id}`);
    } else {
      G = await http('PATCH', `/api/admin/galleries/${G.id}`, { coverId: id });
      toast('Portada actualizada');
    }
    renderDetail();
  });

  $('dCopy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(link(G));
      toast('Enlace copiado');
    } catch {
      prompt('Copia el enlace:', link(G));
    }
  };

  // ---------- Subida ----------
  const drop = $('drop');
  drop.addEventListener('click', (e) => {
    if (!e.target.closest('.progress')) $('fileInput').click();
  });
  $('fileInput').addEventListener('change', (e) => uploadFiles([...e.target.files]));
  ['dragenter', 'dragover'].forEach((ev) =>
    drop.addEventListener(ev, (e) => {
      e.preventDefault();
      drop.classList.add('over');
    })
  );
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('over')));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    uploadFiles([...e.dataTransfer.files]);
  });
  window.addEventListener('beforeunload', (e) => {
    if (uploading) e.preventDefault();
  });

  let uploading = false;
  async function uploadFiles(files) {
    files = files.filter((f) => f.size > 0).sort((a, b) => naturalSort(a.name, b.name));
    if (!files.length || uploading) return;
    uploading = true;
    const before = G.photos.map((p) => p.id);
    const total = files.reduce((s, f) => s + f.size, 0);
    const loaded = new Map();
    let done = 0;
    let failed = 0;
    $('progress').hidden = false;
    const update = () => {
      const sent = [...loaded.values()].reduce((s, v) => s + v, 0);
      $('progressFill').style.width = ((sent / total) * 100).toFixed(1) + '%';
      $('progressText').textContent = `${done} de ${files.length} · ${fmtSize(sent)} / ${fmtSize(total)}`;
    };
    update();

    const queue = [...files];
    const worker = async () => {
      while (queue.length) {
        const f = queue.shift();
        try {
          await sendOne(f, (n) => {
            loaded.set(f, n);
            update();
          });
        } catch (e) {
          failed++;
          toast(`No se pudo subir ${f.name}: ${e.message}`);
        }
        loaded.set(f, f.size);
        done++;
        update();
      }
    };
    await Promise.all([worker(), worker(), worker()]);

    // Orden: las fotos nuevas, por nombre, después de las existentes
    const all = await http('GET', '/api/admin/galleries').then((l) => l.find((g) => g.id === G.id));
    const fresh = all.photos.filter((p) => !before.includes(p.id)).sort((a, b) => naturalSort(a.name, b.name));
    G = await http('PATCH', `/api/admin/galleries/${G.id}`, { order: [...before, ...fresh.map((p) => p.id)] });
    uploading = false;
    $('fileInput').value = '';
    setTimeout(() => ($('progress').hidden = true), 1500);
    toast(failed ? `${files.length - failed} subidas, ${failed} con error` : `${files.length} foto${files.length === 1 ? '' : 's'} subida${files.length === 1 ? '' : 's'}`);
    renderDetail();
  }

  function sendOne(file, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const fd = new FormData();
      fd.append('photos', file, file.name);
      xhr.open('POST', `/api/admin/galleries/${G.id}/photos`);
      xhr.upload.onprogress = (e) => onProgress(e.loaded);
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) return resolve();
        let msg = 'Error ' + xhr.status;
        try {
          msg = JSON.parse(xhr.responseText).error || msg;
        } catch {}
        reject(new Error(msg));
      };
      xhr.onerror = () => reject(new Error('Error de red'));
      xhr.send(fd);
    });
  }

  init();
})();
