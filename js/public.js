// Public availability page. Talks to ONE database function (get_public_map) that
// returns only kiosk codes, shapes and availability — never names, phones or money.
import { money } from './common.js';
import { sb, configured, $, h, fmtDate, waLink, normDigits, DEFAULT_COLORS, statusBg } from './common.js';
import { MapView } from './map.js';
import { startI18n, isEn, setTerms } from './i18n.js';
import { applyTheme, logoNode, UNITS, THEMES } from './themes.js';
import { initFestive, garland, sleigh, countdown, toggleButton, soundButton, jingle, burst } from './festive.js';

// a project link opens that project; the bare link opens the nearest running / upcoming project
let slug = new URLSearchParams(location.search).get('e') || null;
const fromI = $('#from'), toI = $('#to'), q = $('#q');
let data = null, mv = null, selected = null, edition = null;

const TEXT = {
  available: c => `الكشك رقم ${c} متوفر للحجز.`,
  partial: c => `الكشك رقم ${c} متوفر لجزء من الفترة المحددة.`,
  reserved: c => `الكشك رقم ${c} محجوز خلال الفترة المحددة.`,
  disabled: c => `الكشك رقم ${c} غير متاح للإيجار.`,
};
const LEG = { available: 'متوفر', partial: 'متوفر جزئياً', reserved: 'محجوز', disabled: 'غير متاح' };

async function load(first) {
  if (!configured) return closed('الصفحة غير مفعّلة بعد.');
  const { data: d, error } = await sb.rpc('get_public_map', { p_slug: slug, p_from: fromI.value || null, p_to: toI.value || null });
  if (error) { if (first) closed('تعذر تحميل الخريطة. تحقق من الاتصال بالإنترنت ثم أعد تحميل الصفحة.'); return; }
  if (!d) return closed('خريطة الحجز غير متاحة حالياً.');
  data = d; edition = d.edition; slug = edition.slug;
  if (first) {
    const T = applyTheme(edition.event_type || 'christmas');
    setTerms({ unit: edition.unit_kind || 'kiosk', noun: T.noun });
    document.title = `خريطة الأكشاك المتوفرة للحجز — ${edition.name}`;
    $('#t-name').textContent = edition.name;
    projectSwitcher(d.projects || []);
    const lg = logoNode(edition, 'pub'); lg.onclick = e => { jingle(); burst(e.clientX, e.clientY, 18); }; $('#pub-logo').replaceChildren(lg);
    const one = edition.start_date === edition.end_date;
    $('#t-when').textContent = [one ? fmtDate(edition.start_date) : `${fmtDate(edition.start_date)} – ${fmtDate(edition.end_date)}`, edition.event_time ? 'الساعة ' + edition.event_time : '', edition.venue ? '📍 ' + edition.venue : ''].filter(Boolean).join(' · ');
    fromI.value = d.from; toI.value = d.to;
    fromI.min = toI.min = addDaysISO(edition.start_date, -30);
    fromI.max = toI.max = addDaysISO(edition.end_date, 30);
    mv = new MapView($('#map'), { onSelect: k => { selected = k.code; sheet(); }, onBackground: () => { selected = null; sheet(); } });
    mv.setMap(edition.map_url, edition.map_w, edition.map_h);
    $('#count-host').replaceWith(countdown(edition.start_date, edition.end_date, edition.event_time));
  }
  const kiosks = d.kiosks.map(k => ({ ...k, id: k.code, needs_verify: false }));
  mv.setColors({ ...DEFAULT_COLORS, ...(edition.colors || {}) });
  if (first) mv.setZones(edition.zones || []);
  mv.setKiosks(kiosks);
  mv.setStatuses(new Map(kiosks.map(k => [k.id, k.status])));
  if (selected) mv.setSelected([selected]);
  if (first) requestAnimationFrame(() => mv.fit());
  legend();
  filter();
  sheet();
  $('#updated').textContent = 'آخر تحديث ' + new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Baghdad', timeStyle: 'short' }).format(new Date());
}

function projectSwitcher(list) {
  const sel = $('#proj-sel');
  if (!sel || list.length < 2) return;
  sel.replaceChildren(...list.map(p => {
    const T = THEMES[p.event_type] || THEMES.christmas;
    return h('option', { value: p.slug, selected: p.slug === edition.slug }, `${T.icon} ${p.name} — ${p.start_date === p.end_date ? fmtDate(p.start_date) : fmtDate(p.start_date) + ' – ' + fmtDate(p.end_date)}`);
  }));
  sel.hidden = false;
  sel.onchange = () => { const u = new URL(location.href); u.searchParams.set('e', sel.value); location.href = u.href; };
}

function legend() {
  const c = { ...DEFAULT_COLORS, ...(edition.colors || {}) };
  const n = s => data.kiosks.filter(k => k.status === s).length;
  $('#legend').replaceChildren(
    ...['available', 'partial', 'reserved'].map(s => h('span', {}, h('i', { style: { background: statusBg(s, c) } }), LEG[s], ' ', h('b', { class: 'num' }, n(s)))),
    h('span', {}, `${fmtDate(data.from)} – ${fmtDate(data.to)}`),
    ...(edition.zones || []).filter(z => z.color && data.kiosks.some(k => k.zone === z.name)).map(z => h('span', { class: 'zone-key' }, h('i', { style: { borderColor: z.color } }), z.name,
      edition.show_prices && z.price ? h('small', {}, ' ' + money(z.price)) : null)));
}

function filter() {
  const s = normDigits(q.value).trim().toUpperCase().replace(/\s+/g, '');
  if (!s) { mv.setHighlight(null); return; }
  const ids = data.kiosks.filter(k => k.code.toUpperCase().includes(s)).map(k => k.code);
  mv.setHighlight(ids);
  if (ids.length && ids.length <= 4) mv.fit(ids);
}

let chairs = 0, chairsFor = null;
function sheet() {
  const host = $('#sheet-host');
  const k = selected && data?.kiosks.find(x => x.code === selected);
  if (!k) { host.replaceChildren(); return; }
  if (chairsFor !== k.code) { chairsFor = k.code; chairs = 0; }
  const c = { ...DEFAULT_COLORS, ...(edition.colors || {}) };
  const open = k.status === 'available' || k.status === 'partial';
  const U = UNITS[edition.unit_kind] || UNITS.kiosk, one = data.from === data.to;
  const isTable = edition.unit_kind === 'table' && k.capacity;
  chairs = isTable ? Math.min(chairs || k.capacity, k.capacity + 6) : 0;
  const msg = (isEn() ? `Hello, I would like to ask about booking ${U.en} ${k.code} at ${edition.name} ${one ? 'on ' + fmtDate(data.from) : `from ${fmtDate(data.from)} to ${fmtDate(data.to)}`}.`
    : `مرحباً، أود الاستفسار عن حجز ${U.one} رقم ${k.code} في ${edition.name} ${one ? 'بتاريخ ' + fmtDate(data.from) : `للفترة من ${fmtDate(data.from)} إلى ${fmtDate(data.to)}`}.`)
    + (isTable ? (isEn() ? ` Chairs: ${chairs}.` : ` عدد الكراسي: ${chairs}.`) : '');
  const chairsRow = isTable && (k.status === 'available' || k.status === 'partial') ? h('div', { class: 'chairs-row' },
    h('span', {}, '🪑 كم كرسي تحتاج؟'),
    h('div', { class: 'chairs-pick' }, Array.from({ length: Math.min(k.capacity + 4, 20) }, (_, i) => i + 1).map(n => h('button', { type: 'button', class: 'chair' + (n === chairs ? ' on' : '') + (n > k.capacity ? ' extra' : ''),
      onclick: () => { chairs = n; sheet(); } }, n))),
    chairs > k.capacity ? h('small', { class: 'hint' }, `الطاولة فيها ${k.capacity} كراسي، وسنطلب إضافة ${chairs - k.capacity}`) : '') : null;
  host.replaceChildren(h('div', { class: 'sheet', role: 'dialog', 'aria-label': 'الكشك ' + k.code },
    h('div', { class: 'row' },
      h('span', { class: 'code' }, k.code),
      h('span', { class: 'status-pill', style: { background: statusBg(k.status, c) || '#888', color: '#fff', padding: '4px 12px', borderRadius: '999px', fontWeight: 600, fontSize: '13px' } }, LEG[k.status]),
      h('button', { class: 'x', 'aria-label': 'إغلاق', onclick: () => { selected = null; mv.setSelected([]); sheet(); } }, '×')),
    h('p', { class: 'msg' }, TEXT[k.status](k.code)),
    zoneLine(k),
    k.capacity ? h('p', { class: 'hint', style: { margin: 0, fontSize: '15px' } }, edition.unit_kind === 'table' ? `🪑 ${k.capacity} كراسي` : `👥 تتسع لـ ${k.capacity} ${k.capacity > 10 || k.capacity < 3 ? 'شخص' : 'أشخاص'}`) : null,
    chairsRow,
    open ? h('p', { class: 'hint', style: { fontSize: '14px' } }, `للاستفسار يرجى التواصل مع إدارة ${edition.name}.`) : null,
    open ? contactsBlock(msg) : null));
  mv.setSelected([k.code]);
}

const zoneOfK = k => (edition.zones || []).find(z => z.name === k.zone) || null;
function zoneLine(k) {
  const z = zoneOfK(k); if (!z && !k.min_spend) return null;
  const ms = k.min_spend ?? z?.min_spend;
  return h('p', { class: 'zone-line' }, z ? h('span', { class: 'zone-chip', style: { '--z': z.color || '#999' } }, z.name) : null,
    edition.show_prices && z?.price ? h('span', {}, 'السعر ', h('b', { class: 'num' }, money(z.price))) : null,
    edition.show_prices && ms ? h('span', {}, 'الحد الأدنى للطلب ', h('b', { class: 'num' }, money(ms))) : null);
}

function contactsBlock(msg) {
  let list = (edition.contacts || []).filter(c => c && c.phone);
  if (!list.length && (edition.contact_phone || edition.contact_whatsapp)) list = [{ name: '', phone: edition.contact_whatsapp || edition.contact_phone }];
  if (!list.length) return null;
  const tel = p => 'tel:' + normDigits(p).replace(/[^\d+]/g, '');
  if (list.length === 1 && !list[0].name) {
    const c = list[0];
    return h('div', { class: 'acts' },
      h('a', { class: 'btn pine', href: tel(c.phone) }, 'اتصال الآن'),
      h('a', { class: 'btn wa', href: waLink(c.phone, msg), target: '_blank', rel: 'noopener' }, 'استفسار عبر واتساب'));
  }
  return h('div', { class: 'contacts' }, list.map(c => h('div', { class: 'contact' },
    h('div', { class: 'who', 'data-raw': '' }, h('strong', {}, c.name || c.phone), c.name ? h('span', { class: 'num' }, c.phone) : null),
    h('a', { class: 'btn pine small', href: tel(c.phone), 'aria-label': 'اتصال ' + (c.name || c.phone) }, 'اتصال'),
    h('a', { class: 'btn wa small', href: waLink(c.phone, msg), target: '_blank', rel: 'noopener', 'aria-label': 'واتساب ' + (c.name || c.phone) }, 'واتساب'))));
}

function closed(text) {
  document.querySelector('.pub-ctl').hidden = true;
  $('#map').replaceChildren(h('p', { class: 'closed' }, text));
}
function addDaysISO(iso, n) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

fromI.onchange = () => { if (toI.value < fromI.value) toI.value = fromI.value; load(); };
toI.onchange = () => { if (toI.value < fromI.value) fromI.value = toI.value; load(); };
$('#all').onclick = () => { fromI.value = edition.start_date; toI.value = edition.end_date; load(); };
q.oninput = filter;
q.onkeydown = e => { if (e.key === 'Enter') { const s = normDigits(q.value).trim().toUpperCase().replace(/\s+/g, ''); if (data.kiosks.some(k => k.code === s)) { selected = s; sheet(); mv.focus(s); } } };

startI18n();
$('#pub-tools').prepend(toggleButton(), soundButton());
// decorations follow the project's theme, so they start once the project is known
load(true).finally(() => {
  initFestive({ density: 70 });
  garland($('.pub-top'));
  sleigh({ first: 2500 });
});
setInterval(() => { if (!document.hidden) load(); }, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && data) load(); });
