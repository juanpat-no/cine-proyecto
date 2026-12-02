const $ = (s, el = document) => el.querySelector(s);
const money = n => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hora = d => new Date(d).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });
const fecha = d => new Date(d).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' });
const hoyLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const PALETA = ['#e63946', '#f0b955', '#3aa99a', '#5b7fd1', '#9b7bd9', '#ff8a5c', '#8fbf7f', '#e87fa5'];

let HERO_TIMER = null;       // temporizador del carrusel de destacadas
let SECCION_PENDIENTE = null; // sección a la que bajar al volver a la portada
let PROMEDIOS = {}; // promedio de reseñas por película (se llena en la cartelera)

const estado = {
  token: localStorage.getItem('token'),
  usuario: JSON.parse(localStorage.getItem('usuario') || 'null'),
};
const vista = $('#vista');

function toast(msg, tipo = 'ok') {
  const el = document.createElement('div');
  el.textContent = msg;
  if (tipo === 'error') el.className = 'error';
  $('#toast').appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

const guard = fn => async (...args) => {
  try { await fn(...args); } catch (e) { toast(e.message, 'error'); }
};

async function api(ruta, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (estado.token) headers.Authorization = 'Bearer ' + estado.token;
  let body = opts.body;
  if (body && !(body instanceof URLSearchParams)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const r = await fetch(ruta, { method: opts.method || 'GET', headers, body });
  const data = await r.json().catch(() => null);
  if (!r.ok) {
    if (r.status === 401 && estado.token) cerrarSesion(false);
    let msg = 'Error ' + r.status;
    if (data && data.detail) {
      msg = typeof data.detail === 'string' ? data.detail : data.detail.map(e => e.msg).join('. ');
    }
    throw new Error(msg);
  }
  return data;
}

/* ---------- Sesión ---------- */
function pintarNav() {
  const u = estado.usuario;
  $('#nav-user').innerHTML = u
    ? `<a href="#/compras">Mis compras</a>
       ${u.rol === 'admin' ? '<a href="#/admin/dashboard">Administración</a>' : ''}
       <span class="chip">${esc(u.nombre.split(' ')[0])}</span>
       <button class="btn ghost small" id="b-out">Salir</button>`
    : '<button class="btn" id="b-in">Ingresar</button>';
  if ($('#b-in')) $('#b-in').onclick = abrirAuth;
  if ($('#b-out')) $('#b-out').onclick = () => cerrarSesion();
}

function cerrarSesion(avisar = true) {
  estado.token = null; estado.usuario = null;
  localStorage.removeItem('token'); localStorage.removeItem('usuario');
  pintarNav();
  if (avisar) toast('Sesión cerrada');
  if (location.hash === '#/' || location.hash === '') router(); else location.hash = '#/';
}

async function iniciarSesion(correo, password) {
  const r = await api('/auth/login', { method: 'POST', body: new URLSearchParams({ username: correo, password }) });
  estado.token = r.access_token; estado.usuario = r.usuario;
  localStorage.setItem('token', r.access_token);
  localStorage.setItem('usuario', JSON.stringify(r.usuario));
  $('#auth').close();
  pintarNav();
  toast('Bienvenido, ' + r.usuario.nombre.split(' ')[0]);
  router();
}

function abrirAuth() { $('#auth').showModal(); }
function tabAuth(login) {
  $('#f-login').hidden = !login; $('#f-reg').hidden = login;
  $('#t-login').className = login ? 'on' : ''; $('#t-reg').className = login ? '' : 'on';
}
$('#t-login').onclick = () => tabAuth(true);
$('#t-reg').onclick = () => tabAuth(false);
$('#cerrar-auth').onclick = () => $('#auth').close();
$('#f-login').onsubmit = guard(async e => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  await iniciarSesion(d.correo, d.password);
});
$('#f-reg').onsubmit = guard(async e => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  await api('/auth/registro', { method: 'POST', body: d });
  await iniciarSesion(d.correo, d.password);
});

/* ---------- Componentes ---------- */
function matiz(p) {
  let h = 0;
  for (const c of p.genero + p.titulo) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

function fondoAfiche(p, velo = true) {
  const h = matiz(p);
  const base = `linear-gradient(160deg,hsl(${h} 55% 40%),hsl(${(h + 60) % 360} 50% 13%))`;
  if (!p.poster_url) return base;
  return `${velo ? 'linear-gradient(to top,rgba(0,0,0,.88),rgba(0,0,0,0) 55%),' : ''}url('${esc(p.poster_url)}') center/cover,${base}`;
}

function poster(p) {
  const pr = PROMEDIOS[p.id];
  return `<div class="poster" style="background:${fondoAfiche(p)}">
    <span class="clasif">${esc(p.clasificacion)}</span>
    <strong>${esc(p.titulo)}</strong>
    <small>${esc(p.genero)} · ${p.duracion_min} min${pr ? ` · <span class="nota">★ ${pr.promedio.toFixed(1)}</span>` : ''}</small></div>`;
}

const SVG = d => `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONOS = {
  pelicula: SVG('<path d="M8 26h48v26a3 3 0 0 1-3 3H11a3 3 0 0 1-3-3z"/><path d="M8 26 6.5 16.5 52 9l1.5 9.5"/><path d="M15 24l6-9M27 22l6-9M39 20l6-9"/>'),
  ticket: SVG('<path d="M8 20a4 4 0 0 1 4-4h40a4 4 0 0 1 4 4v6a6 6 0 0 0 0 12v6a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4v-6a6 6 0 0 0 0-12z"/><path d="M40 16v32" stroke-dasharray="3 4"/>'),
  calendario: SVG('<rect x="9" y="14" width="46" height="42" rx="5"/><path d="M9 27h46M22 8v11M42 8v11"/>'),
  error: SVG('<path d="M32 8 58 53H6z"/><path d="M32 26v13M32 46v.5"/>'),
};

// `accion` es HTML escrito por nosotros (un botón o un enlace), nunca texto del usuario.
function estadoVacio({ icono = 'pelicula', titulo, texto = '', accion = '' }) {
  return `<div class="estado">${ICONOS[icono]}<h2>${esc(titulo)}</h2>${texto ? `<p>${esc(texto)}</p>` : ''}${accion}</div>`;
}

function tabDia(d) {
  const dt = new Date(d + 'T00:00:00');
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const diff = Math.round((dt - hoy) / 86400000);
  const corto = o => dt.toLocaleDateString('es-CO', o).replace('.', '');
  const nombre = diff === 0 ? 'Hoy' : diff === 1 ? 'Mañana' : corto({ weekday: 'short' });
  return `<button class="dia-tab" data-dia="${d}"><small>${nombre}</small><b>${dt.getDate()}</b><small>${corto({ month: 'short' })}</small>${dt.getDay() === 3 ? '<span class="mini">2x1</span>' : ''}</button>`;
}

function tarjetaFuncion(f) {
  const libres = f.capacidad - f.ocupados;
  const pct = f.capacidad ? Math.round(f.ocupados * 100 / f.capacidad) : 0;
  const llena = libres <= 0;
  const casi = !llena && libres / f.capacidad <= 0.15;
  const cuerpo = `<div class="f-top"><b>${hora(f.inicio)}</b><span class="fmt">${esc(f.tipo_sala)}</span></div>
    <span>${esc(f.sala)}</span>
    <div class="f-precio">${money(f.precio)}</div>
    <i class="ocup${casi ? ' alta' : ''}"><b style="width:${pct}%"></b></i>
    <small>${llena ? 'Agotada' : casi ? `Últimas ${libres} sillas` : `${libres} libres`}</small>`;
  return llena ? `<div class="funcion agotada">${cuerpo}</div>` : `<a class="funcion" href="#/funcion/${f.id}">${cuerpo}</a>`;
}

/* ---------- Portada ---------- */
const recortar = (s, n) => {
  s = String(s || '');
  if (s.length <= n) return s;
  const c = s.slice(0, n), sp = c.lastIndexOf(' ');
  return c.slice(0, sp > 40 ? sp : n).replace(/[.,;:\s]+$/, '') + '…';
};
const diaISO = n => { const d = new Date(); d.setDate(d.getDate() + n); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const diasDesde = iso => Math.floor((Date.now() - new Date(iso + 'T00:00:00')) / 86400000);
const diaMes = iso => new Date(iso + 'T00:00:00').toLocaleDateString('es-CO', { day: 'numeric', month: 'short' }).replace('.', '');
const esEstreno = p => !!p.estreno && diasDesde(p.estreno) >= 0 && diasDesde(p.estreno) <= 14;

const PROMOS = [
  { gran: '2x1', titulo: 'Miércoles de 2x1', texto: 'Por cada 2 boletas pagas 1, en todas las funciones de los miércoles.' },
  { gran: '−20 %', titulo: 'Tarifa de estudiante', texto: 'Marca la casilla al elegir tus asientos. No se acumula con el 2x1: se aplica el descuento mayor.' },
  { gran: '★', titulo: 'Reseñas verificadas', texto: 'Solo opinan quienes compraron boletas y ya vieron la película.' },
];

function agruparHorarios(hoyF, mananaF, idPorTitulo) {
  const ahora = new Date(), por = {};
  const idDe = f => f.pelicula_id || idPorTitulo[f.pelicula];
  hoyF.filter(f => new Date(f.inicio) > ahora).forEach(f => (por[idDe(f)] ||= { cuando: 'Hoy', items: [] }).items.push(f));
  mananaF.forEach(f => {
    const k = idDe(f);
    if (!por[k]) por[k] = { cuando: 'Mañana', items: [] };
    if (por[k].cuando === 'Mañana') por[k].items.push(f);
  });
  return por;
}

function resumenSalas(salas, funciones) {
  const tipos = {};
  salas.forEach(s => {
    const t = (tipos[s.tipo] ||= { tipo: s.tipo, salas: 0, max: 0 });
    t.salas += 1; t.max = Math.max(t.max, s.capacidad || 0);
  });
  funciones.forEach(f => {
    const t = tipos[f.tipo_sala];
    if (t && (!t.desde || f.precio < t.desde)) t.desde = f.precio;
  });
  return ['2D', '3D', 'VIP'].filter(k => tipos[k]).map(k => tipos[k]);
}

function tarjetaPelicula(p, horarios = {}) {
  const pr = PROMEDIOS[p.id], h = horarios[p.id], prox = p.estado === 'proximamente';
  const pie = prox
    ? `<small class="sin-fun">${p.estreno ? 'Estreno ' + diaMes(p.estreno) : 'Muy pronto'}</small>`
    : h && h.items.length
      ? `<div class="horas">${h.items.slice(0, 4).map(f => `<a href="#/funcion/${f.id}">${hora(f.inicio)}</a>`).join('')}</div><small class="sin-fun">${h.cuando}${h.items.length > 4 ? ` · +${h.items.length - 4} más` : ''}</small>`
      : '<small class="sin-fun">Ver horarios</small>';
  return `<article class="peli">
    <a class="peli-img" href="#/pelicula/${p.id}" aria-label="${esc(p.titulo)}" style="background:${fondoAfiche(p, false)}">
      ${prox ? '<span class="badge prox">Próximamente</span>' : esEstreno(p) ? '<span class="badge estreno">Estreno</span>' : ''}
      <span class="clasif">${esc(p.clasificacion)}</span>
      ${pr ? `<span class="nota-chip">★ ${pr.promedio.toFixed(1)}</span>` : ''}
    </a>
    <div class="peli-info">
      <a class="peli-tit" href="#/pelicula/${p.id}">${esc(p.titulo)}</a>
      <small>${esc(p.genero)} · ${p.duracion_min} min</small>
      ${pie}
    </div></article>`;
}

function slideHero(d, i) {
  const h = matiz(d), pr = PROMEDIOS[d.id];
  return `<a class="banner slide${i === 0 ? ' on' : ''}" href="#/pelicula/${d.id}" aria-hidden="${i !== 0}" tabindex="${i === 0 ? 0 : -1}"
      style="background:linear-gradient(110deg,hsl(${h} 55% 32%),hsl(${(h + 60) % 360} 50% 10%))">
    <div class="banner-bg" style="background-image:url('${esc(d.poster_url)}')"></div>
    <div class="banner-txt"><span class="etq">${esEstreno(d) ? 'Estreno' : 'Destacada'}</span><h1>${esc(d.titulo)}</h1>
      <p>${esc(d.genero)} · ${d.duracion_min} min · Clasificación ${esc(d.clasificacion)}${pr ? ` · <b class="nota">★ ${pr.promedio.toFixed(1)}</b>` : ''}</p>
      <p class="sin">${esc(recortar(d.sinopsis, 170))}</p>
      <span class="btn">Ver funciones</span></div>
    <img class="banner-img" src="${esc(d.poster_url)}" alt="" loading="lazy" onerror="this.remove()"></a>`;
}

function iniciarHero(el) {
  if (!el) return;
  const slides = [...el.querySelectorAll('.slide')], puntos = [...el.querySelectorAll('.hero-dots button')];
  if (slides.length < 2) return;
  let i = 0;
  const ir = n => {
    i = (n + slides.length) % slides.length;
    slides.forEach((s, k) => { s.classList.toggle('on', k === i); s.setAttribute('aria-hidden', k !== i); s.tabIndex = k === i ? 0 : -1; });
    puntos.forEach((p, k) => p.classList.toggle('on', k === i));
  };
  el.querySelector('.hero-prev').onclick = () => ir(i - 1);
  el.querySelector('.hero-next').onclick = () => ir(i + 1);
  puntos.forEach((p, k) => p.onclick = () => ir(k));
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const arrancar = () => { clearInterval(HERO_TIMER); HERO_TIMER = setInterval(() => ir(i + 1), 7000); };
  el.onmouseenter = el.onfocusin = () => clearInterval(HERO_TIMER);
  el.onmouseleave = el.onfocusout = arrancar;
  arrancar();
}

function irASeccion(id) {
  const enInicio = !location.hash || location.hash === '#' || location.hash === '#/';
  if (enInicio && $('#' + id)) { $('#' + id).scrollIntoView({ behavior: 'smooth' }); return; }
  SECCION_PENDIENTE = id;
  if (enInicio) router(); else location.hash = '#/';
}

async function vistaCartelera() {
  const [todas, proximas, prom, hoyF, mananaF, salas] = await Promise.all([
    api('/peliculas/?estado=en_cartelera'),
    api('/peliculas/?estado=proximamente'),
    api('/resenas/promedios').catch(() => ({})),
    api(`/funciones/?fecha=${diaISO(0)}`).catch(() => []),
    api(`/funciones/?fecha=${diaISO(1)}`).catch(() => []),
    api('/salas/').catch(() => []),
  ]);
  PROMEDIOS = prom;
  const horarios = agruparHorarios(hoyF, mananaF, Object.fromEntries(todas.map(p => [p.titulo, p.id])));
  const generos = [...new Set(todas.map(p => p.genero))].sort();
  const destacadas = todas.filter(p => p.poster_url)
    .sort((a, b) => (b.estreno || '').localeCompare(a.estreno || '')).slice(0, 5);
  const tipos = resumenSalas(salas, [...hoyF, ...mananaF]);

  vista.innerHTML = `
    ${destacadas.length ? `<section class="hero" aria-roledescription="carousel" aria-label="Películas destacadas">
      ${destacadas.map(slideHero).join('')}
      ${destacadas.length > 1 ? `<button class="hero-btn hero-prev" aria-label="Anterior">‹</button><button class="hero-btn hero-next" aria-label="Siguiente">›</button>
        <div class="hero-dots">${destacadas.map((_, i) => `<button aria-label="Ir a la destacada ${i + 1}"${i === 0 ? ' class="on"' : ''}></button>`).join('')}</div>` : ''}
    </section>` : ''}
    <section id="cartelera">
      <h2 class="sub">Cartelera</h2>
      <div class="filtros">
        <input id="f-q" placeholder="Buscar por título…">
        <select id="f-g"><option value="">Todos los géneros</option>${generos.map(g => `<option>${esc(g)}</option>`).join('')}</select>
        <select id="f-c"><option value="">Toda clasificación</option>${['TP', '+7', '+12', '+15', '+18'].map(c => `<option>${c}</option>`).join('')}</select>
      </div>
      <div id="grid" class="grid"></div>
    </section>
    ${proximas.length ? `<section id="proximamente"><h2 class="sub">Próximamente</h2><div class="riel">${proximas.map(p => tarjetaPelicula(p)).join('')}</div></section>` : ''}
    <section id="promociones"><h2 class="sub">Promociones</h2>
      <div class="promos">${PROMOS.map(x => `<div class="promo-card"><span class="gran">${x.gran}</span><h3>${x.titulo}</h3><p>${x.texto}</p></div>`).join('')}</div></section>
    ${tipos.length ? `<section id="salas"><h2 class="sub">Nuestras salas</h2>
      <div class="promos">${tipos.map(t => `<div class="promo-card"><span class="gran">${esc(t.tipo)}</span>
        <h3>${t.salas} sala${t.salas === 1 ? '' : 's'} · hasta ${t.max} asientos</h3>${t.desde ? `<p>Desde ${money(t.desde)} por boleta</p>` : ''}</div>`).join('')}</div></section>` : ''}`;

  iniciarHero($('.hero'));

  const pintar = guard(async () => {
    const q = new URLSearchParams({ estado: 'en_cartelera' });
    if ($('#f-q').value.trim()) q.set('q', $('#f-q').value.trim());
    if ($('#f-g').value) q.set('genero', $('#f-g').value);
    if ($('#f-c').value) q.set('clasificacion', $('#f-c').value);
    const lista = await api('/peliculas/?' + q);
    $('#grid').innerHTML = lista.length
      ? lista.map(p => tarjetaPelicula(p, horarios)).join('')
      : estadoVacio({ icono: 'pelicula', titulo: 'Sin resultados', texto: 'Prueba con otro título o quita algún filtro.',
          accion: '<button class="btn ghost" id="b-limpiar">Quitar filtros</button>' });
    const lim = $('#b-limpiar');
    if (lim) lim.onclick = () => { $('#f-q').value = ''; $('#f-g').value = ''; $('#f-c').value = ''; pintar(); };
  });
  let t;
  $('#f-q').oninput = () => { clearTimeout(t); t = setTimeout(pintar, 300); };
  $('#f-g').onchange = pintar; $('#f-c').onchange = pintar;
  await pintar();

  if (SECCION_PENDIENTE) {
    const s = $('#' + SECCION_PENDIENTE);
    SECCION_PENDIENTE = null;
    if (s) s.scrollIntoView();
  }
}

async function vistaPelicula(id) {
  const [p, funs, prom] = await Promise.all([
    api('/peliculas/' + id),
    api('/funciones/?pelicula_id=' + id),
    api('/resenas/promedios').catch(() => ({})),
  ]);
  PROMEDIOS = { ...PROMEDIOS, ...prom };
  document.title = p.titulo + ' · CineEstelar';
  const ahora = new Date();
  const porDia = {};
  funs.filter(f => new Date(f.inicio) > ahora).forEach(f => (porDia[f.inicio.slice(0, 10)] ||= []).push(f));
  const dias = Object.keys(porDia).sort();
  const pr = PROMEDIOS[id];
  const nota = pr
    ? `<button class="nota-link" id="b-nota">${estrellas(pr.promedio)} <b>${pr.promedio.toFixed(1)}</b> <span class="n">· ${pr.total} reseña${pr.total === 1 ? '' : 's'}</span></button>`
    : '<span class="nota-link sin">Sin reseñas todavía</span>';

  vista.innerHTML = `
    <a href="#/" class="volver">← Cartelera</a>
    <section class="detalle">
      ${p.poster_url ? `<div class="det-bg" style="background-image:url('${esc(p.poster_url)}')"></div>` : ''}
      <div class="afiche" style="background:${fondoAfiche(p, false)}"></div>
      <div class="det-info">
        <h1>${esc(p.titulo)}</h1>
        <div class="meta"><span>${esc(p.genero)}</span><span>${p.duracion_min} min</span><span class="clasif-chip">${esc(p.clasificacion)}</span></div>
        ${nota}
        <p class="sinopsis">${esc(p.sinopsis || 'Sin sinopsis disponible.')}</p>
        ${dias.length ? '<button class="btn" id="b-funciones">Ver funciones</button>' : ''}
      </div>
    </section>
    <h2 id="funciones-t">Funciones</h2>
    <div id="funciones-box"></div>
    <div id="resenas"></div>`;

  const caja = $('#funciones-box');
  if (!dias.length) {
    caja.innerHTML = estadoVacio({ icono: 'calendario', titulo: 'Sin funciones programadas',
      texto: 'Esta película no tiene horarios próximos. Vuelve pronto o explora el resto de la cartelera.',
      accion: '<a class="btn ghost" href="#/">Ver cartelera</a>' });
  } else {
    caja.innerHTML = `<div class="dias-tabs">${dias.map(tabDia).join('')}</div><div id="panel-dia"></div>`;
    const panel = $('#panel-dia', caja);
    const mostrar = d => {
      caja.querySelectorAll('.dia-tab').forEach(b => b.classList.toggle('on', b.dataset.dia === d));
      panel.innerHTML = `<div class="dia">${fecha(d + 'T00:00:00')}</div>
        ${new Date(d + 'T00:00:00').getDay() === 3 ? '<p class="promo">Miércoles 2x1: por cada 2 boletas pagas 1.</p>' : ''}
        <div class="funciones">${porDia[d].map(tarjetaFuncion).join('')}</div>`;
    };
    caja.querySelectorAll('.dia-tab').forEach(b => b.onclick = () => mostrar(b.dataset.dia));
    mostrar(dias[0]);
  }

  if ($('#b-nota')) $('#b-nota').onclick = () => $('#resenas').scrollIntoView({ behavior: 'smooth' });
  if ($('#b-funciones')) $('#b-funciones').onclick = () => $('#funciones-t').scrollIntoView({ behavior: 'smooth' });
  await cargarResenas(id).catch(() => { $('#resenas').innerHTML = ''; });
}

/* ---------- Reseñas ---------- */
const estrellas = v => `<span class="stars" style="--v:${v}" role="img" aria-label="${v} de 5"></span>`;
const fechaCorta = d => new Date(d).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' });

function itemResena(r, esAdmin) {
  return `<article class="res">
    <div class="res-cab"><b>${esc(r.nombre_usuario)}</b> ${estrellas(r.calificacion)}
      <small>${fechaCorta(r.creada)}${r.editada ? ' · editada' : ''}</small>
      ${esAdmin ? `<button class="btn ghost small" data-del-res="${r.id}">Eliminar</button>` : ''}</div>
    ${r.comentario ? `<p>${esc(r.comentario)}</p>` : ''}</article>`;
}

function formResena(u, mio) {
  if (!u) return '<p class="res-nota">Inicia sesión para dejar tu reseña.</p>';
  if (u.rol !== 'cliente') return '';
  if (!mio || !mio.puede_resenar) return '<p class="res-nota">Podrás reseñar esta película después de ver una función.</p>';
  const m = mio.mia;
  return `<form id="f-res" class="res-form">
    <b>${m ? 'Tu reseña' : 'Deja tu reseña'}</b>
    <div class="star-input" id="star-in" role="radiogroup" aria-label="Calificación">
      ${[1, 2, 3, 4, 5].map(n => `<button type="button" role="radio" data-v="${n}" aria-label="${n} estrellas">★</button>`).join('')}
    </div>
    <textarea name="comentario" rows="3" maxlength="500" placeholder="¿Qué te pareció? (opcional)">${esc(m ? m.comentario : '')}</textarea>
    <div class="acciones" style="justify-content:flex-start;margin:0">
      <button class="btn">${m ? 'Guardar cambios' : 'Publicar reseña'}</button>
      ${m ? '<button class="btn ghost" type="button" id="b-res-del">Eliminar mi reseña</button>' : ''}
    </div></form>`;
}

async function cargarResenas(peliculaId) {
  const cont = $('#resenas');
  const u = estado.usuario;
  const [data, mio] = await Promise.all([
    api(`/peliculas/${peliculaId}/resenas`),
    estado.token && u && u.rol === 'cliente'
      ? api(`/peliculas/${peliculaId}/resenas/mi-estado`) : Promise.resolve(null),
  ]);
  const esAdmin = !!u && u.rol === 'admin';
  const resumen = data.total
    ? `<div class="res-resumen">
        <div class="res-num">${data.promedio.toFixed(1)}</div>
        <div>${estrellas(data.promedio)}<br><small style="color:var(--suave)">${data.total} reseña${data.total === 1 ? '' : 's'}</small></div>
        <div class="res-dist">${[5, 4, 3, 2, 1].map(n => `<div><span>${n}</span><i><b style="width:${data.distribucion[n] * 100 / data.total}%"></b></i><span>${data.distribucion[n]}</span></div>`).join('')}</div>
      </div>`
    : '<p class="res-nota">Aún no hay reseñas de esta película.</p>';

  cont.innerHTML = `<h2 class="sub">Reseñas</h2>${resumen}${formResena(u, mio)}
    <div id="lista-res">${data.resenas.map(r => itemResena(r, esAdmin)).join('')}</div>
    ${data.hay_mas ? '<div class="acciones"><button class="btn ghost" id="mas-res">Ver más reseñas</button></div>' : ''}`;

  const lista = $('#lista-res', cont);
  lista.onclick = guard(async e => {
    const b = e.target.closest('[data-del-res]');
    if (!b || !confirm('¿Eliminar esta reseña?')) return;
    await api('/resenas/' + b.dataset.delRes, { method: 'DELETE' });
    toast('Reseña eliminada');
    await cargarResenas(peliculaId);
  });

  if ($('#mas-res', cont)) {
    let pagina = 1;
    $('#mas-res', cont).onclick = guard(async () => {
      pagina += 1;
      const mas = await api(`/peliculas/${peliculaId}/resenas?pagina=${pagina}`);
      lista.insertAdjacentHTML('beforeend', mas.resenas.map(r => itemResena(r, esAdmin)).join(''));
      if (!mas.hay_mas) $('#mas-res', cont).remove();
    });
  }

  const form = $('#f-res', cont);
  if (!form) return;
  const m = mio.mia;
  let valor = m ? m.calificacion : 0;
  const estrellasIn = form.querySelectorAll('#star-in button');
  const pintarEstrellas = () => estrellasIn.forEach(b => {
    const on = Number(b.dataset.v) <= valor;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', Number(b.dataset.v) === valor);
  });
  estrellasIn.forEach(b => b.onclick = () => { valor = Number(b.dataset.v); pintarEstrellas(); });
  pintarEstrellas();

  form.onsubmit = guard(async e => {
    e.preventDefault();
    if (!valor) { toast('Elige de 1 a 5 estrellas', 'error'); return; }
    const body = { calificacion: valor, comentario: form.comentario.value };
    if (m) await api('/resenas/' + m.id, { method: 'PUT', body });
    else await api(`/peliculas/${peliculaId}/resenas`, { method: 'POST', body });
    toast(m ? 'Reseña actualizada' : 'Reseña publicada');
    await cargarResenas(peliculaId);
  });
  if ($('#b-res-del', cont)) $('#b-res-del', cont).onclick = guard(async () => {
    if (!confirm('¿Eliminar tu reseña?')) return;
    await api('/resenas/' + m.id, { method: 'DELETE' });
    toast('Reseña eliminada');
    await cargarResenas(peliculaId);
  });
}

function cotizar(precio, n, inicio, estudiante) {
  const subtotal = precio * n;
  const d2x1 = new Date(inicio).getDay() === 3 ? precio * Math.floor(n / 2) : 0;
  const dEst = estudiante ? Math.floor(subtotal * 20 / 100) : 0;
  let descuento = 0, tipo = null;
  if (dEst > d2x1) { descuento = dEst; tipo = 'estudiante'; }
  else if (d2x1 > 0) { descuento = d2x1; tipo = '2x1'; }
  return { subtotal, descuento, tipo, total: subtotal - descuento };
}

async function vistaFuncion(id) {
  const f = await api('/funciones/' + id);
  const [p, s, mapa] = await Promise.all([
    api('/peliculas/' + f.pelicula_id), api('/salas/' + f.sala_id), api(`/funciones/${id}/asientos`),
  ]);
  const filas = {};
  mapa.asientos.forEach(a => (filas[a.fila] ||= []).push(a));
  const sel = new Set();
  const esMiercoles = new Date(f.inicio).getDay() === 3;
  vista.innerHTML = `
    <a href="#/pelicula/${p.id}" class="sub" style="color:var(--suave)">← ${esc(p.titulo)}</a>
    <h1>${esc(p.titulo)}</h1>
    <p style="color:var(--suave)">${fecha(f.inicio)} · ${hora(f.inicio)} · ${esc(s.nombre)} (${esc(s.tipo)}) · ${money(f.precio)} por boleta</p>
    ${esMiercoles ? '<p class="promo">Miércoles 2x1: por cada 2 boletas pagas 1.</p>' : ''}
    <div class="sala-wrap">
      <div class="pantalla"></div><div class="pantalla-et">PANTALLA</div>
      ${Object.keys(filas).sort().map(fl => `<div class="fila"><span class="et">${fl}</span>${filas[fl].map((a, i, arr) =>
        `<button class="asiento ${a.estado}${arr.length > 6 && i === Math.floor(arr.length / 2) ? ' pasillo' : ''}" data-c="${a.codigo}" title="${a.codigo}" ${a.estado === 'ocupado' ? 'disabled' : ''}>${a.numero}</button>`).join('')}</div>`).join('')}
    </div>
    <div class="leyenda"><span><i style="background:var(--libre)"></i>Libre</span><span><i style="background:var(--acento)"></i>Seleccionado</span><span><i style="background:var(--ocupado)"></i>Ocupado</span></div>
    <div class="resumen">
      <div id="r-txt">Selecciona hasta 8 asientos</div>
      <label class="chk"><input type="checkbox" id="c-est"> Tarifa de estudiante (−20 %)</label>
      <button class="btn" id="b-comprar" disabled>Comprar</button>
    </div>`;

  const actualizar = () => {
    const n = sel.size;
    if (!n) { $('#r-txt').innerHTML = 'Selecciona hasta 8 asientos'; $('#b-comprar').disabled = true; return; }
    const q = cotizar(f.precio, n, f.inicio, $('#c-est').checked);
    const lista = `<b>${[...sel].sort().join(', ')}</b> · ${n} boleta(s) · `;
    $('#r-txt').innerHTML = q.descuento
      ? `${lista}<s>${money(q.subtotal)}</s> <b>${money(q.total)}</b> <span class="etiqueta">${q.tipo === '2x1' ? '2x1 miércoles' : 'estudiante'} −${money(q.descuento)}</span>`
      : `${lista}<b>${money(q.total)}</b>`;
    $('#b-comprar').disabled = false;
  };
  $('#c-est').onchange = actualizar;
  vista.querySelectorAll('.asiento:not(.ocupado)').forEach(b => b.onclick = () => {
    const c = b.dataset.c;
    if (sel.has(c)) { sel.delete(c); b.classList.remove('sel'); }
    else if (sel.size >= 8) toast('Máximo 8 asientos por compra', 'error');
    else { sel.add(c); b.classList.add('sel'); }
    actualizar();
  });
  $('#b-comprar').onclick = guard(async () => {
    if (!estado.token) { toast('Inicia sesión para comprar', 'error'); abrirAuth(); return; }
    let compra;
    try {
      compra = await api('/compras/', { method: 'POST', body: { funcion_id: id, asientos: [...sel], estudiante: $('#c-est').checked } });
    } catch (e) {
      toast(e.message, 'error');
      vistaFuncion(id);
      return;
    }
    toast('¡Compra realizada!');
    mostrarTicket(compra, p, f, s);
  });
}

const nombreDescuento = t => t === 'estudiante' ? 'Estudiante' : '2x1 miércoles';

function tarjetaCompra(c) {
  const puede = c.estado === 'activa' && new Date(c.inicio) - Date.now() > 2 * 3600 * 1000;
  const mini = c.poster_url ? `background-image:url('${esc(c.poster_url)}')` : '';
  return `<article class="compra ${c.estado}">
    <div class="mini-poster" style="${mini}"></div>
    <div class="compra-info">
      <div class="compra-tit"><b>${esc(c.pelicula)}</b> <span class="etiqueta ${c.estado}">${c.estado}</span></div>
      <small>${fecha(c.inicio)} · ${hora(c.inicio)} · ${esc(c.sala)}</small>
      <div class="chips">${c.asientos.map(a => `<span>${esc(a)}</span>`).join('')}</div>
    </div>
    <div class="compra-pago">
      ${c.descuento ? `<s>${money(c.subtotal)}</s>` : ''}
      <b>${money(c.total)}</b>
      ${c.descuento ? `<span class="etiqueta promo-et">${nombreDescuento(c.tipo_descuento)} −${money(c.descuento)}</span>` : ''}
      <div class="compra-acc">
        ${c.estado === 'activa' ? `<button class="btn small" data-ticket="${c.id}">Ver ticket</button>` : ''}
        ${puede ? `<button class="btn ghost small" data-cancelar="${c.id}">Cancelar</button>` : ''}
      </div>
    </div>
  </article>`;
}

async function vistaCompras() {
  if (!estado.token) {
    vista.innerHTML = estadoVacio({ icono: 'ticket', titulo: 'Inicia sesión',
      texto: 'Entra a tu cuenta para ver tus compras y tus tickets.', accion: '<button class="btn" id="b-login-compras">Ingresar</button>' });
    $('#b-login-compras').onclick = abrirAuth;
    abrirAuth();
    return;
  }
  const lista = await api('/compras/mias');
  const ahora = Date.now();
  const proximas = lista.filter(c => c.estado === 'activa' && new Date(c.inicio) > ahora)
    .sort((a, b) => new Date(a.inicio) - new Date(b.inicio));
  const historial = lista.filter(c => !proximas.includes(c));
  vista.innerHTML = '<h1>Mis compras</h1><p class="sub-txt">Puedes cancelar hasta 2 horas antes de la función.</p>' +
    (lista.length
      ? `${proximas.length ? `<h2 class="sub">Próximas funciones</h2>${proximas.map(tarjetaCompra).join('')}` : ''}
         ${historial.length ? `<h2 class="sub">Historial</h2>${historial.slice(0, 30).map(tarjetaCompra).join('')}` : ''}`
      : estadoVacio({ icono: 'ticket', titulo: 'Aún no tienes compras',
          texto: 'Cuando compres boletas, tus tickets aparecerán aquí.', accion: '<a class="btn" href="#/">Ver la cartelera</a>' }));

  const porId = Object.fromEntries(lista.map(c => [c.id, c]));
  vista.querySelectorAll('[data-ticket]').forEach(b => b.onclick = () => {
    const c = porId[b.dataset.ticket];
    mostrarTicket(c, { titulo: c.pelicula }, { inicio: c.inicio }, { nombre: c.sala, tipo: c.tipo_sala }, true);
  });
  vista.querySelectorAll('[data-cancelar]').forEach(b => b.onclick = guard(async () => {
    if (!confirm('¿Cancelar esta compra?')) return;
    await api(`/compras/${b.dataset.cancelar}/cancelar`, { method: 'POST' });
    toast('Compra cancelada');
    vistaCompras();
  }));
}

function mostrarTicket(c, p, f, s, desdeCompras = false) {
  window.scrollTo(0, 0);
  const barras = [...c.id].map(ch => `<i style="width:${1 + (parseInt(ch, 16) || 1) % 4}px"></i>`).join('');
  vista.innerHTML = `
    <div class="ticket-wrap">
      <p class="ok-msg">${desdeCompras ? 'Tu ticket' : '¡Compra confirmada!'}</p>
      <article class="ticket">
        <small>CINE ESTELAR</small>
        <h2>${esc(p.titulo)}</h2>
        <p>${fecha(f.inicio)} · ${hora(f.inicio)}</p>
        <div class="t-grid">
          <div><small>Sala</small><b>${esc(s.nombre)}</b></div>
          <div><small>Formato</small><b>${esc(s.tipo)}</b></div>
          <div><small>Asientos</small><b>${c.asientos.map(esc).join(', ')}</b></div>
          <div><small>Total</small><b>${money(c.total)}</b></div>
          ${c.descuento ? `<div><small>Descuento</small><b>${nombreDescuento(c.tipo_descuento)} · −${money(c.descuento)}</b></div>` : ''}
        </div>
        <div class="t-corte"></div>
        <div class="t-pie"><div class="barras">${barras}</div><small>N.º ${c.id.slice(-8).toUpperCase()}</small></div>
      </article>
      <div class="acciones">${desdeCompras
        ? '<button class="btn" id="b-volver-compras">Volver a mis compras</button>'
        : '<a class="btn" href="#/compras">Ver mis compras</a><a class="btn ghost" href="#/">Volver a la cartelera</a>'}</div>
    </div>`;
  if (desdeCompras) $('#b-volver-compras').onclick = guard(vistaCompras);
}

/* ---------- Administración ---------- */
async function vistaAdmin(tab = 'dashboard') {
  if (!estado.usuario || estado.usuario.rol !== 'admin') {
    vista.innerHTML = estadoVacio({ icono: 'error', titulo: 'Solo para administradores',
      texto: 'Entra con una cuenta de administrador para ver esta sección.', accion: '<a class="btn ghost" href="#/">Volver a la cartelera</a>' });
    return;
  }
  const tabs = { dashboard: adminDashboard, peliculas: adminPeliculas, salas: adminSalas, funciones: adminFunciones };
  if (!tabs[tab]) tab = 'dashboard';
  vista.innerHTML = `<div class="tabs">${Object.keys(tabs).map(t =>
    `<a class="${t === tab ? 'on' : ''}" href="#/admin/${t}">${t[0].toUpperCase() + t.slice(1)}</a>`).join('')}</div><div id="admin"></div>`;
  await tabs[tab]($('#admin'));
}

const corto = n => n >= 1e6
  ? (n / 1e6).toLocaleString('es-CO', { maximumFractionDigits: 1 }) + ' M'
  : n >= 1e3 ? Math.round(n / 1e3) + ' mil' : String(n);
const FORMATOS = {
  dinero: { tick: v => '$' + corto(v), tip: money },
  pct: { tick: v => v + '%', tip: v => v + '%' },
};

function grafico(id, tipo, etiquetas, datos, titulo, { formato = 'dinero', horizontal = false, color = '#e63946' } = {}) {
  const fmt = FORMATOS[formato];
  const dona = tipo === 'doughnut', linea = tipo === 'line';
  new Chart($('#' + id), {
    type: tipo,
    data: { labels: etiquetas, datasets: [{
      label: titulo, data: datos,
      backgroundColor: dona ? PALETA : linea ? color + '26' : color,
      borderColor: dona ? '#16151f' : color,
      borderWidth: dona ? 3 : linea ? 2 : 0,
      borderRadius: dona || linea ? 0 : 6,
      tension: .35, fill: linea, pointRadius: 0, pointHoverRadius: 5, maxBarThickness: 38,
    }] },
    options: {
      maintainAspectRatio: false,
      indexAxis: horizontal ? 'y' : 'x',
      cutout: dona ? '62%' : undefined,
      interaction: linea ? { mode: 'index', intersect: false } : undefined,
      plugins: {
        legend: { display: dona, position: 'bottom', labels: { boxWidth: 10, boxHeight: 10, usePointStyle: true, padding: 14 } },
        tooltip: { backgroundColor: '#0d0c14', borderColor: '#2c2b3b', borderWidth: 1, padding: 10, callbacks: {
          label: c => ' ' + fmt.tip(typeof c.parsed === 'number' ? c.parsed : (horizontal ? c.parsed.x : c.parsed.y)),
        } },
      },
      scales: dona ? {} : {
        [horizontal ? 'x' : 'y']: { beginAtZero: true, grid: { color: '#2c2b3b' }, border: { display: false }, ticks: { callback: fmt.tick } },
        [horizontal ? 'y' : 'x']: { grid: { display: false }, border: { display: false } },
      },
    },
  });
}

async function adminDashboard(el) {
  el.innerHTML = '<p class="vacio">Cargando reportes…</p>';
  const [r, top, periodo, genero, dia, ocup, baja, clientes] = await Promise.all([
    api('/reportes/resumen'), api('/reportes/peliculas-top?limite=6'),
    api('/reportes/ventas-por-periodo?agrupar=dia&dias=21'), api('/reportes/ingresos-por-genero'),
    api('/reportes/ventas-por-dia-semana'), api('/reportes/ocupacion-por-sala'),
    api('/reportes/funciones-baja-ocupacion'), api('/reportes/clientes-top?limite=5'),
  ]);
  el.innerHTML = `
    <div class="kpis">
      <div class="kpi"><small>Ingresos</small><b>${money(r.ingresos)}</b></div>
      <div class="kpi"><small>Boletas vendidas</small><b>${r.boletas.toLocaleString('es-CO')}</b></div>
      <div class="kpi"><small>Tasa de cancelación</small><b>${r.tasa_cancelacion_pct}%</b></div>
      <div class="kpi"><small>Funciones futuras</small><b>${r.funciones_futuras}</b></div>
      <div class="kpi"><small>Películas en cartelera</small><b>${r.peliculas_en_cartelera}</b></div>
    </div>
    <div class="charts">
      <div class="chart"><h3>Ingresos por película (top)</h3><div><canvas id="g1"></canvas></div></div>
      <div class="chart"><h3>Ingresos por día (últimos 21 días)</h3><div><canvas id="g2"></canvas></div></div>
      <div class="chart"><h3>Ingresos por género</h3><div><canvas id="g3"></canvas></div></div>
      <div class="chart"><h3>Ingresos por día de la semana</h3><div><canvas id="g4"></canvas></div></div>
      <div class="chart"><h3>Ocupación por sala (%)</h3><div><canvas id="g5"></canvas></div></div>
    </div>
    <h2>Funciones con baja ocupación (para reprogramar)</h2>
    <div class="tabla-wrap"><table><tr><th>Película</th><th>Sala</th><th>Fecha</th><th>Ocupación</th></tr>
      ${baja.length ? baja.map(b => `<tr><td>${esc(b.pelicula)}</td><td>${esc(b.sala)}</td><td>${fecha(b.inicio)} ${hora(b.inicio)}</td><td>${b.ocupados}/${b.capacidad} (${b.ocupacion_pct}%)</td></tr>`).join('') : '<tr><td colspan="4">Sin funciones con baja ocupación.</td></tr>'}</table></div>
    <h2>Mejores clientes</h2>
    <div class="tabla-wrap"><table><tr><th>Cliente</th><th>Compras</th><th>Boletas</th><th>Ticket promedio</th><th>Gasto total</th></tr>
      ${clientes.map(c => `<tr><td>${esc(c.cliente)}</td><td>${c.compras}</td><td>${c.boletas}</td><td>${money(c.ticket_promedio)}</td><td>${money(c.gasto)}</td></tr>`).join('')}</table></div>`;
  Chart.defaults.color = '#a09eb4';
  Chart.defaults.font.family = "'DM Sans', system-ui, sans-serif";
  grafico('g1', 'bar', top.map(x => x.pelicula), top.map(x => x.ingresos), 'Ingresos', { horizontal: true });
  grafico('g2', 'line', periodo.map(x => x.periodo.slice(5)), periodo.map(x => x.ingresos), 'Ingresos');
  grafico('g3', 'doughnut', genero.map(x => x.genero), genero.map(x => x.ingresos), 'Ingresos');
  grafico('g4', 'bar', dia.map(x => x.dia), dia.map(x => x.ingresos), 'Ingresos');
  grafico('g5', 'bar', ocup.map(x => x.sala), ocup.map(x => x.ocupacion_pct), 'Ocupación %', { formato: 'pct', color: '#3aa99a' });
}

async function adminPeliculas(el) {
  const lista = await api('/peliculas/');
  const estados = ['en_cartelera', 'proximamente', 'retirada'];
  el.innerHTML = `
    <h2>Nueva película</h2>
    <form id="f-pel" class="form">
      <input name="titulo" placeholder="Título" required>
      <input name="genero" placeholder="Género" required>
      <input name="duracion_min" type="number" min="1" max="400" placeholder="Minutos" required style="width:110px">
      <select name="clasificacion">${['TP', '+7', '+12', '+15', '+18'].map(c => `<option>${c}</option>`).join('')}</select>
      <select name="estado">${estados.map(e => `<option>${e}</option>`).join('')}</select>
      <input name="poster_url" type="url" placeholder="URL del afiche (opcional)" style="flex:1;min-width:200px">
      <input name="sinopsis" placeholder="Sinopsis" style="flex:1;min-width:200px">
      <button class="btn">Crear</button>
    </form>
    <div class="tabla-wrap"><table><tr><th>Título</th><th>Género</th><th>Min</th><th>Clasif.</th><th>Estado</th><th></th></tr>
      ${lista.map(p => `<tr><td>${esc(p.titulo)}</td><td>${esc(p.genero)}</td><td>${p.duracion_min}</td><td>${esc(p.clasificacion)}</td>
        <td><select data-estado="${p.id}">${estados.map(e => `<option ${e === p.estado ? 'selected' : ''}>${e}</option>`).join('')}</select></td>
        <td><button class="btn ghost small" data-poster="${p.id}">Afiche</button>
        <button class="btn ghost small" data-del="${p.id}">Eliminar</button></td></tr>`).join('')}</table></div>`;
  $('#f-pel').onsubmit = guard(async e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    d.duracion_min = Number(d.duracion_min);
    if (!d.poster_url) delete d.poster_url;
    await api('/peliculas/', { method: 'POST', body: d });
    toast('Película creada'); adminPeliculas(el);
  });
  el.querySelectorAll('[data-estado]').forEach(s => s.onchange = guard(async () => {
    await api('/peliculas/' + s.dataset.estado, { method: 'PUT', body: { estado: s.value } });
    toast('Estado actualizado');
  }));
  el.querySelectorAll('[data-poster]').forEach(b => b.onclick = guard(async () => {
    const url = prompt('URL del afiche (debe empezar por https://)');
    if (!url) return;
    await api('/peliculas/' + b.dataset.poster, { method: 'PUT', body: { poster_url: url.trim() } });
    toast('Afiche actualizado'); adminPeliculas(el);
  }));
  el.querySelectorAll('[data-del]').forEach(b => b.onclick = guard(async () => {
    if (!confirm('¿Eliminar esta película?')) return;
    await api('/peliculas/' + b.dataset.del, { method: 'DELETE' });
    toast('Película eliminada'); adminPeliculas(el);
  }));
}

async function adminSalas(el) {
  const lista = await api('/salas/');
  el.innerHTML = `
    <h2>Nueva sala</h2>
    <form id="f-sala" class="form">
      <input name="nombre" placeholder="Nombre" required>
      <select name="tipo"><option>2D</option><option>3D</option><option>VIP</option></select>
      <input name="filas" type="number" min="1" max="26" placeholder="Filas" required style="width:100px">
      <input name="columnas" type="number" min="1" max="30" placeholder="Columnas" required style="width:110px">
      <button class="btn">Crear</button>
    </form>
    <div class="tabla-wrap"><table><tr><th>Sala</th><th>Tipo</th><th>Distribución</th><th>Capacidad</th><th></th></tr>
      ${lista.map(s => `<tr><td>${esc(s.nombre)}</td><td>${esc(s.tipo)}</td><td>${s.filas} filas × ${s.columnas} columnas</td><td>${s.capacidad}</td>
        <td><button class="btn ghost small" data-del="${s.id}">Eliminar</button></td></tr>`).join('')}</table></div>`;
  $('#f-sala').onsubmit = guard(async e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    d.filas = Number(d.filas); d.columnas = Number(d.columnas);
    await api('/salas/', { method: 'POST', body: d });
    toast('Sala creada'); adminSalas(el);
  });
  el.querySelectorAll('[data-del]').forEach(b => b.onclick = guard(async () => {
    if (!confirm('¿Eliminar esta sala?')) return;
    await api('/salas/' + b.dataset.del, { method: 'DELETE' });
    toast('Sala eliminada'); adminSalas(el);
  }));
}

async function adminFunciones(el, dia = hoyLocal()) {
  const [pelis, salas, funs] = await Promise.all([api('/peliculas/'), api('/salas/'), api('/funciones/?fecha=' + dia)]);
  el.innerHTML = `
    <h2>Programar función</h2>
    <form id="f-fun" class="form">
      <select name="pelicula_id">${pelis.filter(p => p.estado !== 'retirada').map(p => `<option value="${p.id}">${esc(p.titulo)}</option>`).join('')}</select>
      <select name="sala_id">${salas.map(s => `<option value="${s.id}">${esc(s.nombre)} (${esc(s.tipo)})</option>`).join('')}</select>
      <input name="inicio" type="datetime-local" required>
      <input name="precio" type="number" min="1000" step="500" placeholder="Precio" required style="width:120px">
      <button class="btn">Programar</button>
    </form>
    <div class="filtros"><label class="campo">Ver funciones del día<input type="date" id="f-dia" value="${dia}"></label></div>
    <div class="tabla-wrap"><table><tr><th>Hora</th><th>Película</th><th>Sala</th><th>Precio</th><th>Ocupación</th><th></th></tr>
      ${funs.length ? funs.map(f => `<tr><td>${hora(f.inicio)} – ${hora(f.fin)}</td><td>${esc(f.pelicula)}</td><td>${esc(f.sala)}</td><td>${money(f.precio)}</td><td>${f.ocupados}/${f.capacidad}</td>
        <td><button class="btn ghost small" data-del="${f.id}">Eliminar</button></td></tr>`).join('') : '<tr><td colspan="6">No hay funciones ese día.</td></tr>'}</table></div>`;
  $('#f-dia').onchange = e => adminFunciones(el, e.target.value || hoyLocal());
  $('#f-fun').onsubmit = guard(async e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    d.precio = Number(d.precio); d.inicio = d.inicio + ':00';
    await api('/funciones/', { method: 'POST', body: d });
    toast('Función programada'); adminFunciones(el, d.inicio.slice(0, 10));
  });
  el.querySelectorAll('[data-del]').forEach(b => b.onclick = guard(async () => {
    if (!confirm('¿Eliminar esta función?')) return;
    await api('/funciones/' + b.dataset.del, { method: 'DELETE' });
    toast('Función eliminada'); adminFunciones(el, dia);
  }));
}

/* ---------- Router ---------- */
const RUTAS = ['', 'pelicula', 'funcion', 'compras', 'admin'];

function esqueleto(ruta) {
  if (ruta === 'pelicula' || ruta === 'funcion') return '<div class="sk" style="height:320px"></div><div class="sk" style="height:110px;margin-top:16px"></div>';
  if (ruta === 'compras') return '<div class="sk fila"></div>'.repeat(4);
  return '<div class="grid">' + '<div class="sk"></div>'.repeat(8) + '</div>';
}

function vistaError(e) {
  const msg = e && e.message ? e.message : '';
  if (e instanceof TypeError) return estadoVacio({ icono: 'error', titulo: 'No pudimos conectar',
    texto: 'Revisa tu conexión. Si es la primera visita, el servidor puede estar despertando: espera unos segundos y reintenta.',
    accion: '<button class="btn" id="b-reintentar">Reintentar</button>' });
  if (/no encontrad|ID inválido/i.test(msg)) return estadoVacio({ icono: 'pelicula', titulo: 'No encontramos lo que buscas',
    texto: 'Puede que la película o la función ya no exista.', accion: '<a class="btn" href="#/">Volver a la cartelera</a>' });
  return estadoVacio({ icono: 'error', titulo: 'Algo salió mal', texto: msg,
    accion: '<button class="btn" id="b-reintentar">Reintentar</button>' });
}

async function router() {
  const [, ruta, id] = location.hash.split('/');
  clearInterval(HERO_TIMER);
  vista.className = 'v-' + (ruta || 'inicio');
  if (SECCION_PENDIENTE === null) window.scrollTo(0, 0);
  document.title = 'CineEstelar';
  if (!RUTAS.includes(ruta || '')) {
    vista.innerHTML = estadoVacio({ icono: 'pelicula', titulo: 'Esta página no existe',
      texto: 'El enlace puede estar mal escrito o ya no estar disponible.', accion: '<a class="btn" href="#/">Ir a la cartelera</a>' });
    return;
  }
  vista.innerHTML = esqueleto(ruta);
  try {
    if (ruta === 'pelicula') await vistaPelicula(id);
    else if (ruta === 'funcion') await vistaFuncion(id);
    else if (ruta === 'compras') await vistaCompras();
    else if (ruta === 'admin') await vistaAdmin(id);
    else await vistaCartelera();
  } catch (e) {
    vista.innerHTML = vistaError(e);
    if ($('#b-reintentar')) $('#b-reintentar').onclick = router;
  }
}

function pintarPromoBar() {
  const barra = $('#promo-bar');
  if (barra) barra.textContent = new Date().getDay() === 3
    ? 'Hoy es miércoles: 2x1 en todas las funciones · Tarifa de estudiante −20 %'
    : 'Todos los miércoles 2x1 en todas las funciones · Tarifa de estudiante −20 % todos los días';
}
document.addEventListener('click', e => {
  const a = e.target.closest('[data-sec]');
  if (!a) return;
  e.preventDefault();
  irASeccion(a.dataset.sec);
});

window.addEventListener('hashchange', router);
pintarPromoBar();
pintarNav();
router();