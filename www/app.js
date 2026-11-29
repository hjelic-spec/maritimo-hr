// Maritimo — pomorska vremenska prognoza za voditelje brodica (Jadran)
// Prognoza + Meteogram + Ruža vjetrova + DHMZ upozorenja + Vodič (Open-Meteo, 3 dana).

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const ARROWS = { N: "↓", NE: "↙", E: "←", SE: "↖", S: "↑", SW: "↗", W: "→", NW: "↘" };
const DANI = ["Nedjelja", "Ponedjeljak", "Utorak", "Srijeda", "Četvrtak", "Petak", "Subota"];

function dirTo8(deg) { return COMPASS[Math.round(deg / 45) % 8]; }
const WIND_NAMES = { NE: "bura (NE)", N: "bura (N)", SE: "jugo (SE)", S: "jugo (S)",
  NW: "maestral (NW)", W: "zapadnjak (W)", SW: "lebić (SW)", E: "levant (E)" };
function windName(deg, speedKn) {
  if (speedKn < 3) return "promjenjiv";
  const d = dirTo8(deg);
  return WIND_NAMES[d] || d;
}
// Semaforska procjena za male brodice
function assess(windKn, gustKn, waveM) {
  let level = "g", title = "Povoljno", sub = "Mirno more, pogodno i za manje plovilo.";
  if (windKn >= 11 || gustKn >= 18 || waveM >= 0.6) {
    level = "a"; title = "Oprez"; sub = "Umjeren vjetar/valovi — manje i otvorene brodice oprezno.";
  }
  if (windKn >= 17 || gustKn >= 25 || waveM >= 1.25) {
    level = "r"; title = "Nepovoljno"; sub = "Jak vjetar ili valovi — odgoditi izlazak.";
  }
  return { level, title, sub };
}

const BEAUFORT = [
  [1,   "tišina"],
  [4,   "lahor"],
  [7,   "povjetarac"],
  [11,  "slab vjetar"],
  [17,  "umjeren vjetar"],
  [22,  "umjereno jak"],
  [28,  "jak vjetar"],
  [34,  "žestok vjetar"],
  [41,  "olujni vjetar"],
  [48,  "jaka oluja"],
  [56,  "vrlo jaka oluja"],
  [64,  "orkanska oluja"],
  [Infinity, "orkan"]
];
function beaufort(kn) {
  for (let i = 0; i < BEAUFORT.length; i++)
    if (kn < BEAUFORT[i][0]) return { n: i, label: BEAUFORT[i][1] };
  return { n: 12, label: BEAUFORT[12][1] };
}

const SEA_STATE = [
  [0.01, "mirno"],
  [0.1,  "gotovo mirno"],
  [0.5,  "malo valovito"],
  [1.25, "umjereno valovito"],
  [2.5,  "valovito"],
  [4,    "jako valovito"],
  [6,    "uzburkano"],
  [9,    "vrlo uzburkano"],
  [14,   "visoko"],
  [Infinity, "iznimno"]
];
function seaState(waveM) {
  if (waveM == null) return null;
  for (let i = 0; i < SEA_STATE.length; i++)
    if (waveM < SEA_STATE[i][0]) return { n: i, label: SEA_STATE[i][1] };
  return { n: 9, label: SEA_STATE[9][1] };
}

const state = { spots: [], center: { lat: 44.72, lon: 14.55 }, active: null,
  wx: null, dhmz: undefined, mgDays: [], mgHours: [],
  capitanies: [], regions: [], regionId: null, regionRe: /$^/, mgDefaultIdx: 0,
  fuelStations: [], vodicFilter: "all",
  model: (() => { try { const m = localStorage.getItem("mgModel"); return m && m !== "best_match" ? m : "italia_meteo_arpae_icon_2i"; } catch (e) { return "italia_meteo_arpae_icon_2i"; } })(),
  windUnit: (() => { try { return localStorage.getItem("windUnit") || "kn"; } catch (e) { return "kn"; } })(),
  allModelData: null, wrIdx: 0, userLocs: [] };

function windDisplay(kn) {
  if (state.windUnit === "kmh") return Math.round(kn * 1.852);
  return Math.round(kn);
}
function windUnitLabel() { return state.windUnit === "kmh" ? "km/h" : "čv"; }

// ---- User locations (localStorage) ----
function loadUserLocs() {
  try { return JSON.parse(localStorage.getItem("userLocs") || "[]"); } catch (e) { return []; }
}
function saveUserLocs(locs) {
  state.userLocs = locs;
  try { localStorage.setItem("userLocs", JSON.stringify(locs)); } catch (e) {}
}
function regionForCoords(lat, lon) {
  if (!state.regions.length) return state.regions[0];
  return state.regions.reduce((best, r) => {
    const d = (r.center.lat - lat) ** 2 + (r.center.lon - lon) ** 2;
    return d < best.d ? { r, d } : best;
  }, { r: state.regions[0], d: Infinity }).r;
}
function applyRegionFromCoords(lat, lon) {
  const r = regionForCoords(lat, lon);
  if (!r) return;
  state.regionId = r.id;
  state.spots = r.spots || [];
  state.center = r.center;
  state.capitanies = r.capitanies || [];
  state.fuelStations = r.fuelStations || [];
  state.regionRe = new RegExp(r.dhmz, "i");
}

// ================= WEATHER =================
// Grupiraj satne podatke po danu → niz od (najviše 3) dana
function groupDays(wx) {
  if (!wx.fc || !wx.fc.hourly) return [];
  const h = wx.fc.hourly;
  const waveByTime = {}, seaByTime = {};
  if (wx.mar && wx.mar.hourly) {
    const mh = wx.mar.hourly;
    mh.time.forEach((t, i) => {
      waveByTime[t] = mh.wave_height ? mh.wave_height[i] : null;
      seaByTime[t] = mh.sea_surface_temperature ? mh.sea_surface_temperature[i] : null;
    });
  }
  const byDate = {};
  h.time.forEach((t, i) => {
    const date = t.slice(0, 10);
    const dt = new Date(t);
    (byDate[date] = byDate[date] || []).push({
      t: dt, hour: dt.getHours(),
      wind: h.wind_speed_10m[i], gust: h.wind_gusts_10m[i], dir: h.wind_direction_10m[i],
      precip: h.precipitation[i], cloud: h.cloud_cover[i],
      pres: h.pressure_msl ? h.pressure_msl[i] : null,
      temp: h.temperature_2m ? h.temperature_2m[i] : null,
      wave: waveByTime[t] != null ? waveByTime[t] : null,
      sea: seaByTime[t] != null ? seaByTime[t] : null
    });
  });
  return Object.keys(byDate).sort().slice(0, 3).map(date => ({ date, hours: byDate[date] }));
}

function dayName(dateStr, idx) {
  if (idx === 0) return "Danas";
  if (idx === 1) return "Sutra";
  return DANI[new Date(dateStr).getDay()];
}
function dayLabelDate(dateStr) {
  const d = new Date(dateStr);
  return `${d.getDate()}. ${d.getMonth() + 1}.`;
}

function dayVerdict(hours) {
  const maxWind = Math.max(...hours.map(x => x.wind));
  const maxGust = Math.max(...hours.map(x => x.gust));
  const waves = hours.map(x => x.wave).filter(v => v != null);
  const maxWave = waves.length ? Math.max(...waves) : null;
  return { ...assess(maxWind, maxGust, maxWave || 0), maxWind, maxGust, maxWave,
    totPrecip: hours.reduce((s, x) => s + (x.precip || 0), 0) };
}

const KRAT_DAN = ["ned", "pon", "uto", "sri", "čet", "pet", "sub"];

// DHMZ upozorenja za vjetar koja se preklapaju s danim danom i odabranim područjem
function severityRank(color) { return color === "red" ? 3 : color === "orange" ? 2 : color === "yellow" ? 1 : 0; }
function dhmzWindForDay(dateStr) {
  const all = state.dhmz;
  if (!all || !all.length) return [];
  const ds = new Date(dateStr + "T00:00:00"), de = new Date(dateStr + "T23:59:59");
  return all.filter(w => {
    if (w.color === "green") return false;
    if (!(w.areas || []).some(a => state.regionRe.test(a))) return false;
    if (!/vjetar|bura|olujno|jugo/i.test(w.event || "")) return false;
    const o = new Date(w.onset), e = new Date(w.expires);
    return o <= de && e >= ds;
  });
}

function dayWarnMarkup(dateStr) {
  const ww = dhmzWindForDay(dateStr);
  if (!ww.length) return { block: "" };
  const worst = ww.reduce((a, w) => severityRank(w.color) > severityRank(a.color) ? w : a, ww[0]);
  const cls = COLOR_TO_LEVEL[worst.color] || "a";
  const rows = ww.map(w => {
    const area = (w.areas || []).filter(a => state.regionRe.test(a))[0] || (w.areas || [])[0] || "";
    return `<div class="wx-warn-row"><b>${w.event}</b> · ${area} · ${fmtRange(w.onset, w.expires)}
      <div class="wx-warn-detail">${w.description || ""}</div></div>`;
  }).join("");
  const block = `<div class="wx-day-warn ${cls}">${rows}
    <a class="wx-warn-link" href="https://meteo.hr/naslovnica-upozorenja.php" target="_blank" rel="noopener">detalji na DHMZ →</a></div>`;
  return { block };
}

const FC_ICONS = {
  wind: `<svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M1,5.5 H9.5 C11,5.5 11,3 9.5,3 H9"/><path d="M1,8.5 H11.5 C13,8.5 13,11 11.5,11 H11"/><path d="M1,11.5 H7 C8.2,11.5 8.2,13.5 7,13.5 H6.5"/></svg>`,
  wave: `<svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M0.5,8 Q3,4 5.5,8 Q8,12 10.5,8 Q13,4 15.5,8"/><path d="M0.5,12 Q3,8 5.5,12 Q8,16 10.5,12"/></svg>`,
  temp: `<svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8,2 V9.5"/><circle cx="8" cy="12" r="2.5"/><circle cx="8" cy="12" r="1" fill="currentColor"/></svg>`,
  sea: `<svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M1,10 Q3,7 5,10 Q7,13 9,10 Q11,7 13,10"/><circle cx="7" cy="5" r="2.5"/></svg>`,
  rain: `<svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M3.5,1 Q3.5,4 1.5,5.5"/><path d="M8,1 Q8,4 6,5.5"/><path d="M12.5,1 Q12.5,4 10.5,5.5"/><path d="M5.5,7 Q5.5,10 3.5,11.5"/><path d="M10,7 Q10,10 8,11.5"/></svg>`,
  cloud: `<svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4,12 H12.5 A3,3 0 0 0 12.5,6 A4.5,4.5 0 0 0 4,7 A3,3 0 0 0 4,12 Z"/></svg>`,
  pres: `<svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="6"/><path d="M8,4 V8 L11,10"/></svg>`
};

function fcWindTimeline(hours, periods) {
  const cells = hours.map(h => {
    const c = windCellColor(Math.round(h.wind));
    return `<div class="fc-tl-cell" style="background:${c.bg}" title="${String(h.hour).padStart(2,'0')}h: ${windDisplay(h.wind)} ${windUnitLabel()}"></div>`;
  });
  const labels = [];
  const step = hours.length > 12 ? 6 : 3;
  for (let i = 0; i < hours.length; i += step) {
    const pct = (i / (hours.length - 1)) * 100;
    labels.push(`<span class="fc-tl-lbl" style="left:${pct}%">${String(hours[i].hour).padStart(2,'0')}</span>`);
  }
  const anchorHours = { jutro: 4, podne: 10, "večer": 16, "noć": 22 };
  const periodsRow = periods && periods.length > 1
    ? `<div class="fc-periods-abs">${periods.map(p => {
        const ah = anchorHours[p.name];
        if (ah == null) return "";
        const idx = hours.findIndex(h => h.hour === ah);
        if (idx < 0) return "";
        const pct = (idx / (hours.length - 1)) * 100;
        return `<div class="fc-period-anchor" style="left:${pct}%"><span class="fc-period-name">${p.name}</span><span class="fc-period-wind" style="color:${p.wc.fg};background:${p.wc.bg}">${ARROWS[p.dirLabel]} ${windDisplay(p.maxW)}</span></div>`;
      }).join("")}</div>` : "";
  return `<div class="fc-timeline">${periodsRow}<div class="fc-tl-bar">${cells.join("")}</div><div class="fc-tl-labels">${labels.join("")}</div></div>`;
}

function fcPeriodSummary(hours) {
  const periods = [
    { name: "jutro", range: [5, 10] },
    { name: "podne", range: [10, 15] },
    { name: "večer", range: [15, 21] },
    { name: "noć", range: [21, 5] }
  ];
  const result = [];
  for (const p of periods) {
    let subset;
    if (p.range[0] < p.range[1]) {
      subset = hours.filter(h => h.hour >= p.range[0] && h.hour < p.range[1]);
    } else {
      subset = hours.filter(h => h.hour >= p.range[0] || h.hour < p.range[1]);
    }
    if (!subset.length) continue;
    const maxW = Math.max(...subset.map(h => h.wind));
    const maxG = Math.max(...subset.map(h => h.gust));
    const avgDir = subset.reduce((s, h) => s + h.dir, 0) / subset.length;
    const wc = windCellColor(Math.round(maxW));
    const dirLabel = dirTo8(avgDir);
    result.push({ name: p.name, maxW, maxG, dirLabel, wc, spanHours: subset.length });
  }
  return result;
}

function renderForecastSummary() {
  const el = document.getElementById("forecastSummary");
  if (!el) return;
  const days = state.mgDays;
  if (!days || !days.length) {
    el.innerHTML = `<div class="card"><div class="detail-empty">Prognoza nedostupna.</div></div>`;
    return;
  }
  el.innerHTML = days.map((d, i) => {
    const v = dayVerdict(d.hours);
    const w = dayWarnMarkup(d.date);
    const temps = d.hours.map(h => h.temp).filter(t => t != null);
    const minT = temps.length ? Math.round(Math.min(...temps)) : "—";
    const maxT = temps.length ? Math.round(Math.max(...temps)) : "—";
    const seas = d.hours.map(h => h.sea).filter(t => t != null);
    const seaT = seas.length ? Math.round(seas.reduce((a, b) => a + b, 0) / seas.length) : null;
    const ss = v.maxWave != null ? seaState(v.maxWave) : null;
    const bf = beaufort(v.maxWind);
    const peakHour = d.hours.reduce((a, h) => h.wind > a.wind ? h : a, d.hours[0]);
    const wDir = windName(peakHour.dir, peakHour.wind);
    const windPct = Math.min(100, Math.round((v.maxWind / 40) * 100));
    const wc = windCellColor(Math.round(v.maxWind));

    const pressures = d.hours.map(h => h.pres).filter(p => p != null);
    const firstPres = pressures.length ? pressures[0] : null;
    const lastPres = pressures.length ? pressures[pressures.length - 1] : null;
    let presTrend = "";
    if (firstPres != null && lastPres != null) {
      const diff = lastPres - firstPres;
      if (diff > 2) presTrend = ` <span style="color:#3a8fd4;font-weight:800">↑</span>`;
      else if (diff > 0.5) presTrend = ` <span style="color:#5cb5a0;font-weight:800">↗</span>`;
      else if (diff > -0.5) presTrend = ` <span style="color:#90a4ae;font-weight:800">→</span>`;
      else if (diff > -2) presTrend = ` <span style="color:#e9a040;font-weight:800">↘</span>`;
      else presTrend = ` <span style="color:#d05050;font-weight:800">↓</span>`;
    }
    const avgPres = pressures.length ? Math.round(pressures.reduce((a, b) => a + b, 0) / pressures.length) : null;

    const clouds = d.hours.map(h => h.cloud).filter(c => c != null);
    const avgCloud = clouds.length ? Math.round(clouds.reduce((a, b) => a + b, 0) / clouds.length) : null;
    let cloudLabel = "";
    if (avgCloud != null) {
      if (avgCloud < 20) cloudLabel = "vedro";
      else if (avgCloud < 40) cloudLabel = "pretežno vedro";
      else if (avgCloud < 60) cloudLabel = "promjenljivo oblačno";
      else if (avgCloud < 80) cloudLabel = "pretežno oblačno";
      else cloudLabel = "oblačno";
    }

    const periods = fcPeriodSummary(d.hours);

    const headerBg = v.level === "r" ? "rgba(224,85,85,0.08)" : v.level === "a" ? "rgba(232,168,48,0.08)" : "rgba(52,199,112,0.06)";
    const headerBorder = v.level === "r" ? "rgba(224,85,85,0.2)" : v.level === "a" ? "rgba(232,168,48,0.2)" : "rgba(52,199,112,0.15)";

    return `<div class="card fc-day-card">
      <div class="fc-day-header" style="background:${headerBg};border-bottom-color:${headerBorder}">
        <span class="fc-day-name">${dayName(d.date, i)} <span class="wx-day-date">${dayLabelDate(d.date)}</span></span>
        <span class="badge ${v.level}">${v.title}</span>
      </div>
      <div class="fc-day-details">
        <div class="fc-detail">
          <div class="fc-detail-icon wind">${FC_ICONS.wind}</div>
          <div class="fc-detail-body">
            <span class="fc-detail-lbl">Vjetar</span>
            <span class="fc-detail-val">${wDir} · do ${windDisplay(v.maxWind)} ${windUnitLabel()} (udari ${windDisplay(v.maxGust)} ${windUnitLabel()}) · Bf ${bf.n} ${bf.label}</span>
            <div class="fc-wind-bar"><div class="fc-wind-bar-fill" style="width:${windPct}%;background:${wc.bg === '#ffffff' ? 'var(--green)' : wc.bg}"></div></div>
          </div>
        </div>
        ${fcWindTimeline(d.hours, periods)}
        <div class="fc-detail">
          <div class="fc-detail-icon wave">${FC_ICONS.wave}</div>
          <div class="fc-detail-body">
            <span class="fc-detail-lbl">Valovi</span>
            <span class="fc-detail-val">do ${v.maxWave != null ? v.maxWave.toFixed(1) : "—"} m${ss ? " · stanje mora " + ss.n + " " + ss.label : ""}</span>
          </div>
        </div>
        <div class="fc-detail">
          <div class="fc-detail-icon temp">${FC_ICONS.temp}</div>
          <div class="fc-detail-body">
            <span class="fc-detail-lbl">Zrak</span>
            <span class="fc-detail-val">${minT}–${maxT} °C</span>
          </div>
        </div>
        ${seaT != null ? `<div class="fc-detail">
          <div class="fc-detail-icon sea">${FC_ICONS.sea}</div>
          <div class="fc-detail-body">
            <span class="fc-detail-lbl">More</span>
            <span class="fc-detail-val">~${seaT} °C</span>
          </div>
        </div>` : ""}
        ${avgCloud != null ? `<div class="fc-detail">
          <div class="fc-detail-icon cloud">${FC_ICONS.cloud}</div>
          <div class="fc-detail-body">
            <span class="fc-detail-lbl">Oblačnost</span>
            <span class="fc-detail-val">${cloudLabel} · ${avgCloud}%</span>
          </div>
        </div>` : ""}
        ${v.totPrecip > 0.1 ? `<div class="fc-detail">
          <div class="fc-detail-icon rain">${FC_ICONS.rain}</div>
          <div class="fc-detail-body">
            <span class="fc-detail-lbl">Kiša</span>
            <span class="fc-detail-val">${v.totPrecip.toFixed(1)} mm</span>
          </div>
        </div>` : ""}
        ${avgPres != null ? `<div class="fc-detail">
          <div class="fc-detail-icon pres">${FC_ICONS.pres}</div>
          <div class="fc-detail-body">
            <span class="fc-detail-lbl">Tlak</span>
            <span class="fc-detail-val">${avgPres} hPa${presTrend}</span>
          </div>
        </div>` : ""}
      </div>
      ${w.block}
    </div>`;
  }).join("");
}

function processWeatherData(wx) {
  const days = groupDays(wx);
  state.mgDays = days;
  if (!days.length) { state.mgHours = []; return; }
  const all = days.flatMap(d => d.hours);
  state.mgHours = all;
  const now = new Date();
  let di = all.findIndex(h => h.t >= now);
  state.mgDefaultIdx = di < 0 ? 0 : di;
}

// ---- Izvedena upozorenja (iz prognoze) ----
function deriveWarnings() {
  const all = state.mgHours;
  const warns = [];

  const peakWind = all.reduce((a, x) => x.wind > a.wind ? x : a, all[0] || { wind: 0 });
  const peakGust = all.reduce((a, x) => x.gust > a.gust ? x : a, all[0] || { gust: 0 });
  if (peakGust.gust >= 25 || peakWind.wind >= 17) {
    const pk = peakGust.gust >= 25 ? peakGust : peakWind;
    warns.push({ level: "r", title: "Jak vjetar",
      detail: `${windName(pk.dir, pk.wind)} — vjetar do ${windDisplay(pk.wind)} ${windUnitLabel()}, udari do ${windDisplay(pk.gust)} ${windUnitLabel()}`, when: pk.t });
  } else if (peakGust.gust >= 18 || peakWind.wind >= 11) {
    const pk = peakGust.gust >= 18 ? peakGust : peakWind;
    warns.push({ level: "a", title: "Umjeren vjetar",
      detail: `${windName(pk.dir, pk.wind)} — vjetar do ${windDisplay(pk.wind)} ${windUnitLabel()}, udari do ${windDisplay(pk.gust)} ${windUnitLabel()}`, when: pk.t });
  }

  const waveVals = all.filter(x => x.wave != null);
  const peakWave = waveVals.reduce((a, x) => x.wave > (a.wave || 0) ? x : a, waveVals[0] || { wave: 0 });
  if (peakWave.wave >= 1.25) warns.push({ level: "r", title: "Valovito more",
    detail: `valovi do ${peakWave.wave.toFixed(1)} m`, when: peakWave.t });
  else if (peakWave.wave >= 0.6) warns.push({ level: "a", title: "Umjereni valovi",
    detail: `valovi do ${peakWave.wave.toFixed(1)} m`, when: peakWave.t });

  const peakRain = all.reduce((a, x) => (x.precip || 0) > (a.precip || 0) ? x : a, all[0] || { precip: 0 });
  if (peakRain.precip >= 10) warns.push({ level: "a", title: "Obilna oborina",
    detail: `do ${peakRain.precip.toFixed(0)} mm/h — moguća grmljavina i naglo pogoršanje`, when: peakRain.t });

  return warns;
}

function whenLabel(d) {
  if (!d) return "";
  const days = ["danas", "sutra"];
  const now = new Date(); const dd = Math.floor((d - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  const day = dd >= 0 && dd <= 1 ? days[dd] : DANI[d.getDay()].toLowerCase();
  return `${day} oko ${String(d.getHours()).padStart(2, "0")}h`;
}

// DHMZ regex se postavlja po odabranom području (state.regionRe)
const COLOR_TO_LEVEL = { yellow: "a", orange: "a", red: "r" };
function regionName() { return (state.regions.find(r => r.id === state.regionId) || {}).name || "područje"; }

function fmtRange(onset, expires) {
  try {
    const o = new Date(onset), e = new Date(expires);
    const d = x => `${x.getDate()}.${x.getMonth() + 1}.`;
    const sameDay = o.toDateString() === e.toDateString();
    return sameDay ? `${d(o)} ${String(o.getHours()).padStart(2, "0")}–${String(e.getHours()).padStart(2, "0")}h`
                   : `${d(o)}–${d(e)}`;
  } catch (e) { return ""; }
}

const IS_NATIVE = typeof window !== "undefined" && window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
const DHMZ_CAP_URL = "https://meteo.hr/upozorenja/cap_hr_today.xml";

function parseDhmzCap(xmlText) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, "application/xml");
  const ns = "urn:oasis:names:tc:emergency:cap:1.2";
  const infos = doc.getElementsByTagNameNS(ns, "info");
  const out = [];
  for (const info of infos) {
    const lang = info.getElementsByTagNameNS(ns, "language")[0];
    if (lang && !lang.textContent.toLowerCase().startsWith("hr")) continue;
    let level = null, color = null;
    for (const p of info.getElementsByTagNameNS(ns, "parameter")) {
      const vn = p.getElementsByTagNameNS(ns, "valueName")[0];
      if (vn && vn.textContent === "awareness_level") {
        const parts = (p.getElementsByTagNameNS(ns, "value")[0]?.textContent || "").split(";").map(s => s.trim());
        if (parts.length >= 2) { level = parseInt(parts[0]) || null; color = parts[1].toLowerCase(); }
      }
    }
    const areas = [];
    for (const a of info.getElementsByTagNameNS(ns, "area")) {
      const desc = a.getElementsByTagNameNS(ns, "areaDesc")[0];
      if (desc && desc.textContent) areas.push(desc.textContent);
    }
    out.push({
      event: info.getElementsByTagNameNS(ns, "event")[0]?.textContent || "",
      severity: info.getElementsByTagNameNS(ns, "severity")[0]?.textContent || "",
      level, color,
      onset: info.getElementsByTagNameNS(ns, "onset")[0]?.textContent || "",
      expires: info.getElementsByTagNameNS(ns, "expires")[0]?.textContent || "",
      areas,
      description: (info.getElementsByTagNameNS(ns, "description")[0]?.textContent || "").trim(),
      instruction: (info.getElementsByTagNameNS(ns, "instruction")[0]?.textContent || "").trim(),
    });
  }
  return out;
}

async function fetchDhmz() {
  try {
    if (IS_NATIVE) {
      const r = await fetch(DHMZ_CAP_URL);
      if (!r.ok) return null;
      const xml = await r.text();
      return parseDhmzCap(xml);
    }
    const r = await fetch("/api/warnings");
    if (!r.ok) return null;
    const j = await r.json();
    return j.warnings || [];
  } catch (e) { return null; }
}

function dhmzRows(all) {
  if (all === null) return `<div class="warn-note">DHMZ upozorenja trenutno nedostupna.</div>`;
  const mine = all.filter(w => w.color !== "green" && (w.areas || []).some(a => state.regionRe.test(a)));
  if (!mine.length) return "";
  return mine.map(w => {
    const lvl = COLOR_TO_LEVEL[w.color] || "a";
    const area = (w.areas || []).filter(a => state.regionRe.test(a))[0] || (w.areas || [])[0] || "";
    return `<div class="warn-row ${lvl}"><span class="warn-dot"></span>
      <div><b>${w.event}</b> <span class="warn-when">${fmtRange(w.onset, w.expires)}</span><br>
      <span class="warn-detail">${area}${w.description ? " · " + w.description : ""}</span></div></div>`;
  }).join("");
}

function renderWarnings(dhmz) {
  const el = document.getElementById("warnings");
  const marineEl = document.getElementById("warnMarine");
  const marine = deriveWarnings();
  if (!marine.length) {
    marineEl.hidden = true;
  } else {
    marineEl.hidden = false;
    const marineRows = marine.map(w => `<div class="warn-row ${w.level}"><span class="warn-dot"></span>
        <div><b>${w.title}</b> <span class="warn-when">${whenLabel(w.when)}</span><br>
        <span class="warn-detail">${w.detail}</span></div></div>`).join("");
    marineEl.innerHTML =
      `<div class="warn-head">🌊 More i vjetar <span class="warn-src">automatski iz prognoze</span></div>` + marineRows +
      `<div class="warn-jump" role="button" tabindex="0"
         onclick="document.getElementById('warnings').scrollIntoView({behavior:'smooth',block:'start'})">
         ⚠️ Ovo je automatski izračun. <b>Obavezno provjerite službena upozorenja</b> na kartici ispod ↓
       </div>`;
  }

  const dhmzHtml = dhmz === undefined
    ? `<div class="warn-note">učitavam DHMZ…</div>` : dhmzRows(dhmz);
  const hasReal = dhmz !== undefined && dhmzHtml !== "";
  if (dhmz !== undefined && !hasReal) {
    el.hidden = true;
  } else {
    el.hidden = false;
    el.innerHTML = `
      <div class="warn-head">⚠️ Službena upozorenja <span class="warn-src">DHMZ · ${regionName()}</span></div>
      ${dhmzHtml}
      <a class="warn-official" href="https://meteo.hr/naslovnica-upozorenja.php" target="_blank" rel="noopener">
        Sve regije na DHMZ-u →</a>`;
  }
}

// Učitaj vrijeme za lokaciju i osvježi tab Vrijeme
async function loadWeather(lat, lon, name) {
  state.wx = { name, lat, lon, fc: null, mar: null, loading: true };
  state.allModelData = null;
  const mgEl = document.getElementById("meteograms");
  if (mgEl) mgEl.innerHTML = '<div class="card wg-loading"><div class="detail-empty">⏳ Učitavam sve modele prognoze...</div></div>';
  const data = await fetchAllModelsWeather(lat, lon);
  state.allModelData = data;
  let modelIdx = ALL_MODELS.findIndex(m => m.key === state.model);
  if (modelIdx < 0 || !data.models[modelIdx]) modelIdx = ALL_MODELS.findIndex(m => m.isDefault);
  if (modelIdx < 0) modelIdx = 0;
  state.wx = { fc: data.models[modelIdx], mar: data.marine, name, lat, lon };
  processWeatherData(state.wx);
  renderForecastSummary();
  renderWarnings(state.dhmz);
  refreshWindRose();
  if (document.getElementById("tab-meteogram").classList.contains("active")) renderMultiModelMeteogram();
  return state.wx;
}

async function setRegion(id, opts = {}) {
  const r = state.regions.find(x => x.id === id) || state.regions[0];
  if (!r) return;
  state.regionId = r.id;
  state.spots = r.spots || [];
  state.center = r.center;
  state.capitanies = r.capitanies || [];
  state.fuelStations = r.fuelStations || [];
  state.regionRe = new RegExp(r.dhmz, "i");
  wireSos();
  renderVodic();
  if (opts.skipWeather) return;
  const lat = opts.lat != null ? opts.lat : r.center.lat;
  const lon = opts.lon != null ? opts.lon : r.center.lon;
  const name = opts.name || (r.name + " (centar)");
  await loadWeather(lat, lon, name);
}

// ================= SELECTION =================
async function selectUserLoc(idx) {
  const loc = state.userLocs[idx];
  if (!loc) return;
  applyRegionFromCoords(loc.lat, loc.lon);
  wireSos();
  renderVodic();
  const sel = document.getElementById("locSelect");
  if (sel) sel.value = idx;
  try { localStorage.setItem("lastLocIdx", idx); } catch (e) {}
  await loadWeather(loc.lat, loc.lon, loc.name);
}

// ================= Radar =================
function wireRadar() {
  const btn = document.getElementById("btn-radar-refresh");
  if (!btn) return;
  btn.addEventListener("click", () => {
    const img = document.getElementById("dhmz-radar-img");
    if (img) img.src = "https://vrijeme.hr/kompozit-stat.png?" + Date.now();
  });
}

// ================= UI wiring =================
function wireTabs() {
  const tabs = document.querySelectorAll(".tab");

  function activateTab(name, pushHistory) {
    const btn = document.querySelector(`.tab[data-tab="${name}"]`);
    const pane = document.getElementById("tab-" + name);
    if (!btn || !pane) return;
    tabs.forEach(x => x.classList.remove("active"));
    btn.classList.add("active");
    document.querySelectorAll(".tabpane").forEach(p => p.classList.remove("active"));
    pane.classList.add("active");
    if (pushHistory && location.hash.slice(1) !== name) {
      history.pushState({ tab: name }, "", "#" + name);
    }
    if (name === "ruza" && state.mgHours.length) {
      setTimeout(() => drawWindRose(state.mgHours[state.wrIdx || 0]), 50);
    }
    if (name === "meteogram") {
      setTimeout(() => {
        renderMultiModelMeteogram();
        if (!state.allModelData && state.wx && state.wx.lat != null) {
          fetchAllModelsWeather(state.wx.lat, state.wx.lon).then(data => {
            state.allModelData = data;
            renderMultiModelMeteogram();
          });
        }
      }, 50);
    }
  }

  tabs.forEach(t => t.addEventListener("click", () => activateTab(t.dataset.tab, true)));

  window.addEventListener("popstate", () => {
    activateTab(location.hash.slice(1) || "vrijeme", false);
  });

  const initial = location.hash.slice(1);
  if (initial) activateTab(initial, false);
}

let _sosWired = false;
function wireSos() {
  const modal = document.getElementById("sosModal");
  if (!_sosWired) {
    document.getElementById("sosBtn").onclick = () => { modal.hidden = false; };
    document.getElementById("sosClose").onclick = () => { modal.hidden = true; };
    modal.addEventListener("click", e => { if (e.target === modal) modal.hidden = true; });
    _sosWired = true;
  }
  const c = state.capitanies[0];
  document.getElementById("nearestCapt").innerHTML = c
    ? `<span class="sos-num">LK</span><span>${c.name} — <a href="tel:${c.phone.replace(/\s/g, "")}">${c.phone}</a> · VHF ${c.vhf}</span>`
    : "";
}

function esc(s) { const d = document.createElement("div"); d.textContent = s; return d.innerHTML; }

function fillLocSelect() {
  const sel = document.getElementById("locSelect");
  if (!sel) return;
  if (!state.userLocs.length) {
    sel.innerHTML = `<option value="">— dodaj lokacije na karti —</option>`;
    return;
  }
  sel.innerHTML = state.userLocs.map((l, i) => `<option value="${i}">${esc(l.name)}</option>`).join("");
  sel.onchange = () => selectUserLoc(+sel.value);
}

function wireLocBar() {
  const gps = document.getElementById("gpsBtn");
  gps.onclick = () => locateUser({ silent: false });
  const mapBtn = document.getElementById("mapBtn");
  mapBtn.onclick = () => openMapPicker();
}

function locateUser({ silent = false } = {}) {
  if (!navigator.geolocation) { if (!silent) alert("GPS nije dostupan u ovom pregledniku."); return Promise.resolve(false); }
  const gps = document.getElementById("gpsBtn");
  gps.disabled = true; gps.textContent = "⏳";
  return new Promise(resolve => {
    navigator.geolocation.getCurrentPosition(async pos => {
      const la = pos.coords.latitude, lo = pos.coords.longitude;
      gps.disabled = false; gps.textContent = "📍";
      applyRegionFromCoords(la, lo);
      wireSos();
      renderVodic();
      await loadWeather(la, lo, "📍 Moja lokacija");
      resolve(true);
    }, err => {
      gps.disabled = false; gps.textContent = "📍";
      if (!silent) alert("Ne mogu dohvatiti GPS lokaciju: " + err.message);
      resolve(false);
    }, { enableHighAccuracy: true, timeout: 10000 });
  });
}

function wireWindUnit() {
  const sel = document.getElementById("windUnitSelect");
  if (!sel) return;
  sel.value = state.windUnit;
  sel.onchange = () => {
    state.windUnit = sel.value;
    try { localStorage.setItem("windUnit", state.windUnit); } catch (e) {}
    renderForecastSummary();
    renderWarnings(state.dhmz);
    refreshWindRose();
    if (document.getElementById("tab-meteogram").classList.contains("active")) renderMultiModelMeteogram();
  };
}

// Izbor modela prognoze (Open-Meteo) — pamti se i osvježava meteogram
function wireModel() {
  const sel = document.getElementById("modelSelect");
  if (!sel) return;
  sel.value = state.model;
  sel.onchange = () => {
    state.model = sel.value;
    try { localStorage.setItem("mgModel", state.model); } catch (e) {}
    if (state.allModelData) {
      let idx = ALL_MODELS.findIndex(m => m.key === state.model);
      if (idx >= 0 && state.allModelData.models[idx]) {
        state.wx = { ...state.wx, fc: state.allModelData.models[idx] };
        processWeatherData(state.wx);
        renderForecastSummary();
        renderWarnings(state.dhmz);
        refreshWindRose();
        return;
      }
    }
    if (state.wx) loadWeather(state.wx.lat, state.wx.lon, state.wx.name);
  };
}

// ================= VODIČ =================
const OBJ_ICONS = { port: "⚓", marina: "🛥️", anchorage: "🏖️", fuel: "⛽" };
const OBJ_LABELS = { port: "Luka", marina: "Marina", anchorage: "Sidrište", fuel: "Pumpa" };
const OBJ_CLS = { anchorage: "obj-anch", marina: "obj-mar", port: "obj-port", fuel: "obj-fuel" };

function renderObjCard(obj) {
  const icon = OBJ_ICONS[obj.type] || "📍";
  const label = OBJ_LABELS[obj.type] || obj.type;
  const cls = OBJ_CLS[obj.type] || "obj-fuel";
  let details = "";
  if (obj.depth) details += `<div class="obj-row"><b>Dubina:</b> ${obj.depth}</div>`;
  if (obj.phone) details += `<div class="obj-row"><b>Tel:</b> <a href="tel:${obj.phone.replace(/\s/g, "")}">${obj.phone}</a></div>`;
  if (obj.operator) details += `<div class="obj-row"><b>Operater:</b> ${obj.operator}</div>`;
  if (obj.hours) details += `<div class="obj-row"><b>Radno vrijeme:</b> ${obj.hours}</div>`;
  if (obj.shelter) details += `<div class="obj-row"><b>Zaštita:</b> ${obj.shelter}</div>`;
  if (obj.seabed) details += `<div class="obj-row"><b>Dno:</b> ${obj.seabed}</div>`;
  if (obj.buoys != null) details += `<div class="obj-row"><b>Plutače:</b> ${obj.buoys === true ? "da" : obj.buoys === false ? "ne" : obj.buoys}</div>`;
  if (obj.notes) details += `<div class="obj-note">${obj.notes}</div>`;
  return `<div class="obj-card card">
    <div class="obj-head"><span class="obj-name">${icon} ${obj.name}</span><span class="obj-badge ${cls}">${label}</span></div>
    <div class="obj-loc">${obj.lat.toFixed(4)}° N, ${obj.lon.toFixed(4)}° E</div>
    ${details ? `<div class="obj-details">${details}</div>` : ""}
  </div>`;
}

function hrPlural(n, one, few, many) {
  const m = n % 10, c = n % 100;
  if (m === 1 && c !== 11) return `${n} ${one}`;
  if (m >= 2 && m <= 4 && (c < 12 || c > 14)) return `${n} ${few}`;
  return `${n} ${many}`;
}

function renderVodic() {
  const el = document.getElementById("vodicList");
  const countEl = document.getElementById("vodicCount");
  if (!el) return;
  const f = state.vodicFilter;
  const all = [...state.spots, ...state.fuelStations.map(s => ({ ...s, type: "fuel" }))];
  const items = f === "all" ? all : all.filter(s => s.type === f);
  if (countEl) countEl.textContent = hrPlural(items.length, "objekt", "objekta", "objekata");
  el.innerHTML = items.length ? items.map(renderObjCard).join("") : `<div class="card"><div class="detail-empty">Nema objekata za ovaj filter.</div></div>`;
}

function wireVodicTab() {
  const box = document.getElementById("vodicFilters");
  if (!box) return;
  box.addEventListener("click", e => {
    const btn = e.target.closest(".obj-filter");
    if (!btn) return;
    box.querySelectorAll(".obj-filter").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    state.vodicFilter = btn.dataset.f;
    renderVodic();
  });
}

// ================= PULL-TO-REFRESH =================
function wirePullToRefresh() {
  const pane = document.getElementById("tab-vrijeme");
  if (!pane) return;
  const indicator = document.getElementById("ptrIndicator");
  let startY = 0, pulling = false, triggered = false;

  pane.addEventListener("touchstart", e => {
    if (pane.scrollTop > 5) return;
    startY = e.touches[0].clientY;
    pulling = true;
    triggered = false;
  }, { passive: true });

  pane.addEventListener("touchmove", e => {
    if (!pulling) return;
    const dy = e.touches[0].clientY - startY;
    if (dy < 0) { indicator.classList.remove("pulling"); return; }
    if (pane.scrollTop > 0) return;
    const progress = Math.min(dy / 80, 1);
    if (progress >= 1) {
      indicator.textContent = "↑ Pusti za osvježavanje";
      triggered = true;
    } else {
      indicator.textContent = "↓ Povuci za osvježavanje";
      triggered = false;
    }
    indicator.classList.add("pulling");
  }, { passive: true });

  pane.addEventListener("touchend", async () => {
    if (!pulling) return;
    pulling = false;
    if (triggered && state.wx) {
      indicator.textContent = "⏳ Osvježavam…";
      indicator.classList.remove("pulling");
      indicator.classList.add("refreshing");
      await loadWeather(state.wx.lat, state.wx.lon, state.wx.name);
      state.dhmz = await fetchDhmz();
      if (state.wx) renderWarnings(state.dhmz);
      indicator.textContent = "✓ Ažurirano";
      setTimeout(() => { indicator.classList.remove("refreshing"); }, 800);
    } else {
      indicator.classList.remove("pulling");
    }
  });
}

// ================= MAP PICKER =================
let _map = null;
let _mapMarkers = [];
let _pendingLatLng = null;

function openMapPicker() {
  const modal = document.getElementById("mapModal");
  modal.hidden = false;
  if (!_map) {
    _map = L.map("mapContainer", { zoomControl: true }).setView([43.5, 15.5], 7);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap",
      maxZoom: 18
    }).addTo(_map);
    const coordEl = document.createElement("div");
    coordEl.className = "map-coords-overlay";
    document.getElementById("mapContainer").appendChild(coordEl);
    function updateCoords() {
      const c = _map.getCenter();
      coordEl.textContent = c.lat.toFixed(4) + "°N, " + c.lng.toFixed(4) + "°E";
    }
    _map.on("move", updateCoords);
    updateCoords();
    _map.on("click", e => {
      if (state.userLocs.length >= 5) return;
      _pendingLatLng = e.latlng;
      const bar = document.getElementById("mapNameBar");
      const inp = document.getElementById("mapNameInput");
      bar.hidden = false;
      inp.value = "";
      inp.focus();
    });
  }
  setTimeout(() => _map.invalidateSize(), 100);
  renderMapMarkers();
  renderMapLocList();
  document.getElementById("mapNameBar").hidden = true;

  function confirmName() {
    const inp = document.getElementById("mapNameInput");
    const name = (inp.value || "").trim();
    if (!name || !_pendingLatLng) return;
    const loc = { name, lat: +_pendingLatLng.lat.toFixed(4), lon: +_pendingLatLng.lng.toFixed(4) };
    state.userLocs.push(loc);
    saveUserLocs(state.userLocs);
    renderMapMarkers();
    renderMapLocList();
    fillLocSelect();
    document.getElementById("mapNameBar").hidden = true;
    _pendingLatLng = null;
  }
  document.getElementById("mapNameOk").onclick = confirmName;
  document.getElementById("mapNameInput").onkeydown = e => { if (e.key === "Enter") confirmName(); };
  document.getElementById("mapNameCancel").onclick = () => {
    document.getElementById("mapNameBar").hidden = true;
    _pendingLatLng = null;
  };

  document.getElementById("mapClose").onclick = () => { modal.hidden = true; };
  document.getElementById("mapDone").onclick = () => {
    modal.hidden = true;
    if (state.userLocs.length) {
      const lastIdx = +(localStorage.getItem("lastLocIdx") || 0);
      const idx = lastIdx < state.userLocs.length ? lastIdx : 0;
      selectUserLoc(idx);
    }
  };
  modal.onclick = e => { if (e.target === modal) modal.hidden = true; };
}

function renderMapMarkers() {
  _mapMarkers.forEach(m => _map.removeLayer(m));
  _mapMarkers = [];
  state.userLocs.forEach((loc, i) => {
    const m = L.marker([loc.lat, loc.lon]).addTo(_map)
      .bindPopup(`<b>${esc(loc.name)}</b><br>${loc.lat}°N, ${loc.lon}°E`);
    _mapMarkers.push(m);
  });
}

function renderMapLocList() {
  const el = document.getElementById("mapLocList");
  if (!state.userLocs.length) {
    el.innerHTML = `<div class="map-loc-empty">Dodirni kartu za dodavanje lokacije</div>`;
    return;
  }
  el.innerHTML = state.userLocs.map((l, i) =>
    `<div class="map-loc-item">
      <span class="loc-name">${i + 1}. ${esc(l.name)}</span>
      <span class="loc-coords">${l.lat}°N, ${l.lon}°E</span>
      <button class="loc-del" data-idx="${i}" title="Obriši">✕</button>
    </div>`
  ).join("");
  el.querySelectorAll(".loc-del").forEach(btn => {
    btn.onclick = () => {
      state.userLocs.splice(+btn.dataset.idx, 1);
      saveUserLocs(state.userLocs);
      renderMapMarkers();
      renderMapLocList();
      fillLocSelect();
    };
  });
}

// ================= MULTI-MODEL WINDGURU METEOGRAM =================
const ALL_MODELS = [
  { key: "italia_meteo_arpae_icon_2i", label: "ARPAE ICON-2I", desc: "Italija / Jadran", isDefault: true },
  { key: "meteofrance_seamless", label: "Météo-France", desc: "ARPEGE / AROME" },
  { key: "ecmwf_ifs025", label: "ECMWF IFS", desc: "Europa" },
  { key: "icon_seamless", label: "DWD ICON", desc: "Njemačka" },
  { key: "gfs_seamless", label: "NOAA GFS", desc: "SAD" }
];

function windCellColor(kn) {
  if (kn == null) return { bg: '#f0f0f0', fg: '#999' };
  if (kn < 2) return { bg: '#ffffff', fg: '#4a6070' };
  if (kn < 5) return { bg: '#e1f5fe', fg: '#1a3a5c' };
  if (kn < 8) return { bg: '#b2ebf2', fg: '#1a3a5c' };
  if (kn < 12) return { bg: '#80cbc4', fg: '#1a3a5c' };
  if (kn < 16) return { bg: '#a5d6a7', fg: '#1a3a5c' };
  if (kn < 20) return { bg: '#fff176', fg: '#3a3000' };
  if (kn < 25) return { bg: '#ffb74d', fg: '#3a2000' };
  if (kn < 30) return { bg: '#ff8a65', fg: '#fff' };
  if (kn < 40) return { bg: '#ef5350', fg: '#fff' };
  return { bg: '#ab47bc', fg: '#fff' };
}
function waveCellColor(m) {
  if (m == null) return { bg: '#f0f0f0', fg: '#999' };
  if (m < 0.2) return { bg: '#ffffff', fg: '#4a6070' };
  if (m < 0.5) return { bg: '#e0f7fa', fg: '#1a3a5c' };
  if (m < 1.0) return { bg: '#80deea', fg: '#1a3a5c' };
  if (m < 1.5) return { bg: '#4dd0e1', fg: '#1a3a5c' };
  if (m < 2.0) return { bg: '#ffb74d', fg: '#3a2000' };
  if (m < 3.0) return { bg: '#ff8a65', fg: '#fff' };
  return { bg: '#ef5350', fg: '#fff' };
}
function tempCellColor(t) {
  if (t == null) return { bg: '#f0f0f0', fg: '#999' };
  if (t < 5) return { bg: '#bbdefb', fg: '#1a3a5c' };
  if (t < 10) return { bg: '#b2ebf2', fg: '#1a3a5c' };
  if (t < 15) return { bg: '#c8e6c9', fg: '#1a3a5c' };
  if (t < 20) return { bg: '#fff9c4', fg: '#3a3000' };
  if (t < 25) return { bg: '#ffe0b2', fg: '#3a2000' };
  if (t < 30) return { bg: '#ffab91', fg: '#3a1000' };
  return { bg: '#ef9a9a', fg: '#611' };
}
function cloudCellColor(pct) {
  if (pct == null) return { bg: '#f0f0f0', fg: '#999' };
  const g = Math.round(255 - (pct / 100) * 80);
  return { bg: `rgb(${g},${Math.min(255,g+2)},${Math.min(255,g+5)})`, fg: pct > 60 ? '#3a4550' : '#7a8890' };
}
function rainCellColor(mm) {
  if (mm == null || mm < 0.05) return { bg: '#ffffff', fg: '#ccc' };
  if (mm < 0.5) return { bg: '#e3f2fd', fg: '#1a3a5c' };
  if (mm < 2) return { bg: '#90caf9', fg: '#1a3a5c' };
  if (mm < 5) return { bg: '#42a5f5', fg: '#fff' };
  if (mm < 10) return { bg: '#1e88e5', fg: '#fff' };
  return { bg: '#1565c0', fg: '#fff' };
}

async function fetchAllModelsWeather(lat, lon) {
  const fetches = ALL_MODELS.map(m => {
    const cp = m.isDefault ? '&current=wind_speed_10m,wind_gusts_10m,wind_direction_10m,temperature_2m,precipitation,cloud_cover' : '';
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      `${cp}&hourly=wind_speed_10m,wind_gusts_10m,wind_direction_10m,precipitation,cloud_cover,pressure_msl,temperature_2m` +
      `&wind_speed_unit=kn&timezone=Europe%2FZagreb&forecast_days=3&models=${m.key}`;
    return fetch(url).then(r => r.json()).then(d => d.error ? null : d).catch(() => null);
  });
  const mUrl = `https://marine-api.open-meteo.com/v1/marine?latitude=${lat}&longitude=${lon}` +
    `&current=wave_height,sea_surface_temperature&hourly=wave_height,sea_surface_temperature&timezone=Europe%2FZagreb&forecast_days=3`;
  fetches.push(fetch(mUrl).then(r => r.json()).then(d => d.error ? null : d).catch(() => null));
  const results = await Promise.allSettled(fetches);
  return {
    models: ALL_MODELS.map((_, i) => results[i].status === 'fulfilled' ? results[i].value : null),
    marine: results[ALL_MODELS.length].status === 'fulfilled' ? results[ALL_MODELS.length].value : null
  };
}

function buildMultiModelTable(allData, marineData, times) {
  if (!times.length) return '<div class="detail-empty">Prognoza nedostupna.</div>';
  const n = times.length;
  const daySpans = [];
  let curDate = null, curStart = 0;
  times.forEach((t, i) => {
    if (t.date !== curDate) {
      if (curDate) daySpans.push({ date: curDate, start: curStart, count: i - curStart });
      curDate = t.date; curStart = i;
    }
  });
  if (curDate) daySpans.push({ date: curDate, start: curStart, count: n - curStart });

  const cl = (val, colors, fmt) => {
    const display = val == null ? '—' : (fmt ? fmt(val) : val);
    return `<td class="wg-cell" style="background:${colors.bg};color:${colors.fg}">${display}</td>`;
  };

  let html = '<div class="wg-container"><table class="wg-table"><thead>';
  html += '<tr class="wg-day-row"><th class="wg-label-cell wg-corner"></th>';
  daySpans.forEach((ds, idx) => {
    const d = new Date(ds.date + 'T00:00:00');
    const name = idx === 0 ? 'Danas' : idx === 1 ? 'Sutra' : DANI[d.getDay()];
    html += `<th colspan="${ds.count}" class="wg-day-cell">${name} ${d.getDate()}.${d.getMonth()+1}.</th>`;
  });
  html += '</tr><tr class="wg-hour-row"><th class="wg-label-cell wg-corner">h</th>';
  times.forEach(t => {
    const cls = t.hour === 0 ? ' wg-midnight' : (t.hour % 6 === 0 ? ' wg-6h' : '');
    html += `<th class="wg-time-cell${cls}">${String(t.hour).padStart(2,'0')}</th>`;
  });
  html += '</tr></thead><tbody>';

  if (marineData && marineData.hourly) {
    const mh = marineData.hourly;
    const waveByTime = {}, seaByTime = {};
    (mh.time || []).forEach((t, i) => {
      waveByTime[t] = mh.wave_height ? mh.wave_height[i] : null;
      seaByTime[t] = mh.sea_surface_temperature ? mh.sea_surface_temperature[i] : null;
    });
    html += `<tr class="wg-section-row"><td class="wg-label-cell wg-section-label" colspan="${n+1}">🌊 Pomorski model</td></tr>`;
    html += '<tr class="wg-data-row"><td class="wg-label-cell wg-rlabel"><span class="wg-row-icon" style="background:#1baf7a"></span>Valovi m</td>';
    times.forEach(t => { const v = waveByTime[t.iso]; html += cl(v, waveCellColor(v), v => v.toFixed(1)); });
    html += '</tr><tr class="wg-data-row"><td class="wg-label-cell wg-rlabel"><span class="wg-row-icon" style="background:#1baf7a"></span>More °C</td>';
    times.forEach(t => { const v = seaByTime[t.iso]; html += cl(v, tempCellColor(v), v => Math.round(v)); });
    html += '</tr>';
  }

  allData.forEach((md, mIdx) => {
    const model = ALL_MODELS[mIdx];
    if (!md || !md.hourly) {
      html += `<tr class="wg-section-row"><td class="wg-label-cell wg-section-label" colspan="${n+1}">${model.isDefault ? '⚡' : '📡'} ${model.label} — <span class="wg-section-err">nedostupno</span></td></tr>`;
      return;
    }
    const h = md.hourly, valByTime = {};
    h.time.forEach((t, i) => {
      valByTime[t] = {
        wind: h.wind_speed_10m ? h.wind_speed_10m[i] : null,
        gust: h.wind_gusts_10m ? h.wind_gusts_10m[i] : null,
        dir: h.wind_direction_10m ? h.wind_direction_10m[i] : null,
        temp: h.temperature_2m ? h.temperature_2m[i] : null,
        cloud: h.cloud_cover ? h.cloud_cover[i] : null,
        precip: h.precipitation ? h.precipitation[i] : null,
        pres: h.pressure_msl ? h.pressure_msl[i] : null,
      };
    });
    const badge = model.isDefault ? ' (zadano)' : '';
    const icon = model.isDefault ? '⚡' : '📡';
    html += `<tr class="wg-section-row${model.isDefault ? ' wg-default-model' : ''}"><td class="wg-label-cell wg-section-label" colspan="${n+1}">${icon} ${model.label} <span class="wg-section-desc">— ${model.desc}${badge}</span></td></tr>`;

    html += `<tr class="wg-data-row"><td class="wg-label-cell wg-rlabel"><span class="wg-row-icon" style="background:#2a78d6"></span>Vjetar ${windUnitLabel()}</td>`;
    times.forEach(t => { const v = valByTime[t.iso]; const w = v ? v.wind : null; html += cl(w, windCellColor(w), v => windDisplay(v)); });
    html += '</tr>';

    html += `<tr class="wg-data-row"><td class="wg-label-cell wg-rlabel"><span class="wg-row-icon" style="background:#9ec5f4"></span>Udari ${windUnitLabel()}</td>`;
    times.forEach(t => { const v = valByTime[t.iso]; const g = v ? v.gust : null; html += cl(g, windCellColor(g), v => windDisplay(v)); });
    html += '</tr>';

    html += '<tr class="wg-data-row wg-dir-row"><td class="wg-label-cell wg-rlabel"><span class="wg-row-icon" style="background:#5f7f9e"></span>Smjer</td>';
    times.forEach(t => {
      const v = valByTime[t.iso]; const d = v ? v.dir : null;
      if (d != null) {
        const rot = Math.round((d + 180) % 360);
        html += `<td class="wg-cell wg-dir-cell" style="background:#f4f7fa;color:#3a5570"><span class="wg-arrow" style="transform:rotate(${rot}deg)">↑</span></td>`;
      } else {
        html += '<td class="wg-cell" style="background:#f0f0f0;color:#999">—</td>';
      }
    });
    html += '</tr>';

    html += '<tr class="wg-data-row"><td class="wg-label-cell wg-rlabel"><span class="wg-row-icon" style="background:#eb6834"></span>Temp °C</td>';
    times.forEach(t => { const v = valByTime[t.iso]; const temp = v ? v.temp : null; html += cl(temp, tempCellColor(temp), v => Math.round(v)); });
    html += '</tr>';

    html += '<tr class="wg-data-row"><td class="wg-label-cell wg-rlabel"><span class="wg-row-icon" style="background:#a0adb8"></span>Oblaci %</td>';
    times.forEach(t => { const v = valByTime[t.iso]; const c = v ? v.cloud : null; html += cl(c, cloudCellColor(c), v => Math.round(v)); });
    html += '</tr>';

    html += '<tr class="wg-data-row"><td class="wg-label-cell wg-rlabel"><span class="wg-row-icon" style="background:#4d94e8"></span>Kiša mm</td>';
    times.forEach(t => { const v = valByTime[t.iso]; const r = v ? v.precip : null; html += cl(r, rainCellColor(r), v => v < 0.05 ? '' : v.toFixed(1)); });
    html += '</tr>';

    html += '<tr class="wg-data-row wg-dir-row"><td class="wg-label-cell wg-rlabel"><span class="wg-row-icon" style="background:#5a48c4"></span>Tlak</td>';
    times.forEach((t, ti) => {
      const v = valByTime[t.iso]; const p = v ? v.pres : null;
      if (p == null) { html += '<td class="wg-cell" style="background:#f0f0f0;color:#999">—</td>'; return; }
      const prevT = ti > 0 ? times[ti - 1] : null;
      const prevV = prevT ? valByTime[prevT.iso] : null;
      const prevP = prevV ? prevV.pres : null;
      const diff = prevP != null ? p - prevP : 0;
      let arrow, bg, fg;
      if (diff > 0.5) { arrow = '↑'; bg = '#e3f2fd'; fg = '#1565c0'; }
      else if (diff > 0.15) { arrow = '↗'; bg = '#e8f5e9'; fg = '#2e7d32'; }
      else if (diff > -0.15) { arrow = '→'; bg = '#f5f5f5'; fg = '#757575'; }
      else if (diff > -0.5) { arrow = '↘'; bg = '#fff3e0'; fg = '#e65100'; }
      else { arrow = '↓'; bg = '#fce4ec'; fg = '#c62828'; }
      html += `<td class="wg-cell wg-dir-cell" style="background:${bg};color:${fg}" title="${Math.round(p)} hPa"><span class="wg-arrow">${arrow}</span></td>`;
    });
    html += '</tr>';
  });

  html += '</tbody></table></div>';
  return html;
}

function renderMultiModelMeteogram() {
  const el = document.getElementById('meteograms');
  if (!el) return;
  const data = state.allModelData;
  if (!data) {
    el.innerHTML = '<div class="card wg-loading"><div class="detail-empty">⏳ Učitavam sve modele prognoze...</div></div>';
    return;
  }
  const refModel = data.models.find(m => m && m.hourly);
  if (!refModel) {
    el.innerHTML = '<div class="card"><div class="detail-empty">Prognoza nedostupna.</div></div>';
    return;
  }
  const times = refModel.hourly.time.map(t => {
    const dt = new Date(t);
    return { iso: t, date: t.slice(0, 10), hour: dt.getHours(), day: dt.getDay(), dt };
  });
  const tableHtml = buildMultiModelTable(data.models, data.marine, times);
  el.innerHTML = `
    <div class="wg-header-legends">
      <div class="wg-color-legend">
        <span class="wg-legend-title">Vjetar (${windUnitLabel()}):</span>
        <span class="wg-legend-swatch" style="background:#e1f5fe">${windDisplay(2)}</span>
        <span class="wg-legend-swatch" style="background:#b2ebf2">${windDisplay(5)}</span>
        <span class="wg-legend-swatch" style="background:#80cbc4">${windDisplay(8)}</span>
        <span class="wg-legend-swatch" style="background:#a5d6a7">${windDisplay(12)}</span>
        <span class="wg-legend-swatch" style="background:#fff176;color:#3a3000">${windDisplay(16)}</span>
        <span class="wg-legend-swatch" style="background:#ffb74d;color:#3a2000">${windDisplay(20)}</span>
        <span class="wg-legend-swatch" style="background:#ff8a65;color:#fff">${windDisplay(25)}</span>
        <span class="wg-legend-swatch" style="background:#ef5350;color:#fff">${windDisplay(30)}</span>
        <span class="wg-legend-swatch" style="background:#ab47bc;color:#fff">${windDisplay(40)}+</span>
      </div>
      <div class="wg-color-legend">
        <span class="wg-legend-title">Valovi (m):</span>
        <span class="wg-legend-swatch" style="background:#e0f7fa">0.2</span>
        <span class="wg-legend-swatch" style="background:#80deea">0.5</span>
        <span class="wg-legend-swatch" style="background:#4dd0e1">1.0</span>
        <span class="wg-legend-swatch" style="background:#ffb74d;color:#3a2000">1.5</span>
        <span class="wg-legend-swatch" style="background:#ff8a65;color:#fff">2.0</span>
        <span class="wg-legend-swatch" style="background:#ef5350;color:#fff">3.0+</span>
      </div>
    </div>
    ${tableHtml}
    <div class="wg-footer">
      <div class="wg-source">Izvor: Open-Meteo · valovi: pomorski model · svi modeli prikazani za usporedbu</div>
    </div>`;
}

// ================= BOOT =================
async function boot() {
  wireTabs();
  try {
    const data = await (await fetch("data/spots.json")).json();
    state.regions = data.regions || [];
  } catch (e) {
    const errEl = document.getElementById("forecastSummary") || document.getElementById("meteograms");
    if (errEl) errEl.innerHTML = `<div class="card"><div class="detail-empty">Ne mogu učitati podatke.</div></div>`;
    return;
  }
  if (!state.regions.length) return;
  state.userLocs = loadUserLocs();
  wireLocBar();
  fillLocSelect();
  wireModel();
  wireWindUnit();
  wireVodicTab();
  wireRadar();
  wireWindRose();
  wirePullToRefresh();

  if (state.userLocs.length) {
    const lastIdx = +(localStorage.getItem("lastLocIdx") || 0);
    const idx = lastIdx < state.userLocs.length ? lastIdx : 0;
    await selectUserLoc(idx);
  } else {
    await setRegion(state.regions[0].id);
    setTimeout(() => openMapPicker(), 500);
  }
  state.dhmz = await fetchDhmz();
  if (state.wx) renderWarnings(state.dhmz);
}

// ================= RUŽA VJETROVA (Wind Rose) =================
const WR_WINDS = [
  { dir: "N",  deg: 0,   name: "Tramuntana" },
  { dir: "NE", deg: 45,  name: "Bura" },
  { dir: "E",  deg: 90,  name: "Levanat" },
  { dir: "SE", deg: 135, name: "Jugo" },
  { dir: "S",  deg: 180, name: "Oštro" },
  { dir: "SW", deg: 225, name: "Lebić" },
  { dir: "W",  deg: 270, name: "Pulenat" },
  { dir: "NW", deg: 315, name: "Maestral" }
];

function buildCurrentHour(wx) {
  if (!wx || !wx.fc || !wx.fc.current) return null;
  const fc = wx.fc.current;
  const mar = (wx.mar && wx.mar.current) || {};
  const t = new Date(fc.time);
  return {
    t,
    hour: t.getHours(),
    wind: fc.wind_speed_10m,
    gust: fc.wind_gusts_10m,
    dir: fc.wind_direction_10m,
    temp: fc.temperature_2m != null ? fc.temperature_2m : null,
    precip: fc.precipitation != null ? fc.precipitation : 0,
    cloud: fc.cloud_cover != null ? fc.cloud_cover : null,
    pres: null,
    wave: mar.wave_height != null ? mar.wave_height : null,
    sea: mar.sea_surface_temperature != null ? mar.sea_surface_temperature : null,
    isCurrent: true
  };
}

function wrColor(windKn) {
  const c = windCellColor(Math.round(windKn));
  return { fill: c.bg + "dd", stroke: c.bg === '#ffffff' ? '#90b0c8' : c.bg, text: c.fg };
}

function wrMaxScale(windKn, gustKn) {
  const peak = Math.max(windKn, gustKn, 10);
  if (peak <= 15) return 15;
  if (peak <= 20) return 20;
  if (peak <= 30) return 30;
  if (peak <= 40) return 40;
  if (peak <= 50) return 50;
  return Math.ceil(peak / 10) * 10;
}

function wrIntensity(windKn, maxKn) {
  return Math.min(1, windKn / maxKn);
}

function drawWindRose(hour) {
  const canvas = document.getElementById("wrCanvas");
  if (!canvas) return;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const size = Math.round(rect.width);
  if (size < 10) return;
  canvas.width = size * dpr;
  canvas.height = size * dpr;
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  const cx = size / 2, cy = size / 2;
  const outerPad = size * 0.09;
  const R = size * 0.5 - outerPad;
  const innerR = size * 0.19;

  const maxKn = hour ? wrMaxScale(hour.wind, hour.gust) : 20;
  const ringStep = maxKn <= 15 ? 5 : maxKn <= 30 ? 10 : 20;

  ctx.clearRect(0, 0, size, size);

  // outer circle
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.strokeStyle = "#c0ced8";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // ring guides
  for (let kn = ringStep; kn <= maxKn; kn += ringStep) {
    const rr = innerR + (R - innerR) * (kn / maxKn);
    ctx.beginPath();
    ctx.arc(cx, cy, rr, 0, Math.PI * 2);
    ctx.strokeStyle = "#e0e8f0";
    ctx.lineWidth = 0.6;
    ctx.stroke();
  }

  // direction lines
  for (let i = 0; i < 8; i++) {
    const ang = (i * 45 - 90) * Math.PI / 180;
    ctx.beginPath();
    ctx.moveTo(cx + innerR * 0.6 * Math.cos(ang), cy + innerR * 0.6 * Math.sin(ang));
    ctx.lineTo(cx + R * Math.cos(ang), cy + R * Math.sin(ang));
    ctx.strokeStyle = i % 2 === 0 ? "#d8e2ec" : "#e8eff5";
    ctx.lineWidth = i % 2 === 0 ? 1 : 0.6;
    ctx.stroke();
  }

  // scale labels along NW axis to avoid overlap with wedge
  ctx.font = "600 8px Inter, system-ui, sans-serif";
  ctx.fillStyle = "#a0b0c0";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const labelAng = (-90) * Math.PI / 180;
  for (let kn = ringStep; kn <= maxKn; kn += ringStep) {
    const rr = innerR + (R - innerR) * (kn / maxKn);
    ctx.fillText(kn, cx + 1, cy - rr + 1);
  }

  // compass rose star background
  const starOuter = R * 0.97;
  const starInner = R * 0.38;
  const starMid = innerR + (R - innerR) * 0.5;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const ang = (i * 45 - 90) * Math.PI / 180;
    const tipR = (i % 2 === 0) ? starOuter : starMid;
    const notchR = starInner;
    const notchAng = ((i * 45 - 90) - 22.5) * Math.PI / 180;
    if (i === 0) ctx.moveTo(cx + notchR * Math.cos(notchAng), cy + notchR * Math.sin(notchAng));
    ctx.lineTo(cx + tipR * Math.cos(ang), cy + tipR * Math.sin(ang));
    const nextNotchAng = ((i * 45 - 90) + 22.5) * Math.PI / 180;
    ctx.lineTo(cx + notchR * Math.cos(nextNotchAng), cy + notchR * Math.sin(nextNotchAng));
  }
  ctx.closePath();
  ctx.fillStyle = "rgba(44,79,110,0.04)";
  ctx.fill();
  ctx.strokeStyle = "rgba(44,79,110,0.1)";
  ctx.lineWidth = 0.8;
  ctx.stroke();

  const dirIdx = hour ? COMPASS.indexOf(dirTo8(hour.dir)) : -1;
  const col = hour ? wrColor(hour.wind) : null;
  const bf = hour ? beaufort(hour.wind) : null;

  if (hour) {
    const dirDeg = hour.dir;
    const centerAng = (dirDeg - 90) * Math.PI / 180;
    const halfWedge = 22.5 * Math.PI / 180;
    const intensity = wrIntensity(hour.wind, maxKn);
    const wedgeR = innerR + (R - innerR) * Math.max(0.1, intensity);

    // gust fill (lighter, behind wind wedge)
    if (hour.gust > hour.wind) {
      const gustR = innerR + (R - innerR) * Math.max(0.1, wrIntensity(hour.gust, maxKn));
      const gustCol = wrColor(hour.gust);
      ctx.beginPath();
      ctx.arc(cx, cy, gustR, centerAng - halfWedge, centerAng + halfWedge);
      ctx.arc(cx, cy, innerR, centerAng + halfWedge, centerAng - halfWedge, true);
      ctx.closePath();
      ctx.fillStyle = gustCol.fill.replace(/dd$/, "55");
      ctx.fill();
      ctx.strokeStyle = gustCol.stroke;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // wind wedge (from inner ring, not center)
    ctx.beginPath();
    ctx.arc(cx, cy, wedgeR, centerAng - halfWedge, centerAng + halfWedge);
    ctx.arc(cx, cy, innerR, centerAng + halfWedge, centerAng - halfWedge, true);
    ctx.closePath();
    ctx.fillStyle = col.fill;
    ctx.fill();
    ctx.strokeStyle = col.stroke;
    ctx.lineWidth = 2;
    ctx.stroke();

    // arrow in wedge
    const midWedgeR = (innerR + wedgeR) / 2;
    const arrowTipR = wedgeR - 6;
    const arrowBaseR = midWedgeR;
    const perpAng = centerAng + Math.PI / 2;
    const aw = Math.min(6, (wedgeR - innerR) * 0.15);
    ctx.beginPath();
    ctx.moveTo(cx + arrowTipR * Math.cos(centerAng), cy + arrowTipR * Math.sin(centerAng));
    ctx.lineTo(cx + arrowBaseR * Math.cos(centerAng) + aw * Math.cos(perpAng),
               cy + arrowBaseR * Math.sin(centerAng) + aw * Math.sin(perpAng));
    ctx.lineTo(cx + arrowBaseR * Math.cos(centerAng) - aw * Math.cos(perpAng),
               cy + arrowBaseR * Math.sin(centerAng) - aw * Math.sin(perpAng));
    ctx.closePath();
    ctx.fillStyle = "#fff";
    ctx.globalAlpha = 0.9;
    ctx.fill();
    ctx.globalAlpha = 1;

    // Beaufort label
    const bfLabelR = innerR + (wedgeR - innerR) * 0.35;
    ctx.save();
    ctx.translate(cx + bfLabelR * Math.cos(centerAng), cy + bfLabelR * Math.sin(centerAng));
    ctx.rotate(centerAng + Math.PI / 2);
    ctx.font = "800 11px Inter, system-ui, sans-serif";
    ctx.fillStyle = col.text;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Bf " + bf.n, 0, 0);
    ctx.restore();
  }

  // direction labels and wind names outside circle
  const dirR = R + outerPad * 0.25;
  const labelR = R + outerPad * 0.5 + 6;
  WR_WINDS.forEach((w, i) => {
    const ang = (w.deg - 90) * Math.PI / 180;
    const isActive = i === dirIdx;
    let rot = w.deg;
    if (rot > 90 && rot < 270) rot += 180;
    const rotRad = rot * Math.PI / 180;

    ctx.save();
    ctx.translate(cx + dirR * Math.cos(ang), cy + dirR * Math.sin(ang));
    ctx.rotate(rotRad);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = isActive ? "800 13px Inter, system-ui, sans-serif" : "700 12px Inter, system-ui, sans-serif";
    ctx.fillStyle = isActive ? "#2c4f6e" : "#6b8da8";
    ctx.fillText(w.dir, 0, 0);
    ctx.restore();

    ctx.save();
    ctx.translate(cx + labelR * Math.cos(ang), cy + labelR * Math.sin(ang));
    ctx.rotate(rotRad);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = isActive ? "800 11px Inter, system-ui, sans-serif" : "600 10px Inter, system-ui, sans-serif";
    ctx.fillStyle = isActive ? "#2c4f6e" : "#8a9fb5";
    ctx.fillText(w.name, 0, 0);
    ctx.restore();
  });

  // center circle with glass effect
  ctx.beginPath();
  ctx.arc(cx, cy, innerR - 1, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.fill();
  ctx.strokeStyle = "#c8d8e8";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  if (!hour) {
    ctx.fillStyle = "#8a9fb5";
    ctx.font = "500 13px Inter, system-ui, sans-serif";
    ctx.fillText("Ucitaj prognozu", cx, cy);
    return;
  }

  // center: wind name + direction degrees
  ctx.fillStyle = "#2c4f6e";
  ctx.font = "800 13px Inter, system-ui, sans-serif";
  ctx.fillText(ARROWS[dirTo8(hour.dir)] + " " + windName(hour.dir, hour.wind), cx, cy - 32);

  ctx.fillStyle = "#8a9fb5";
  ctx.font = "600 9px Inter, system-ui, sans-serif";
  ctx.fillText(Math.round(hour.dir) + "°", cx, cy - 20);

  // wind speed
  ctx.fillStyle = col.stroke;
  ctx.font = "700 13px Inter, system-ui, sans-serif";
  ctx.fillText(windDisplay(hour.wind) + " (udari " + windDisplay(hour.gust) + ") " + windUnitLabel(), cx, cy - 7);

  // Beaufort description
  ctx.fillStyle = "#6b8da8";
  ctx.font = "600 10px Inter, system-ui, sans-serif";
  ctx.fillText(bf.label + " (Bf " + bf.n + ")", cx, cy + 6);

  // wave height
  ctx.fillStyle = "#1baf7a";
  ctx.font = "800 13px Inter, system-ui, sans-serif";
  ctx.fillText((hour.wave != null ? hour.wave.toFixed(1) + " m" : "—"), cx, cy + 22);

  // sea state
  const ss = hour.wave != null ? seaState(hour.wave) : null;
  if (ss) {
    ctx.fillStyle = "#15966a";
    ctx.font = "600 9px Inter, system-ui, sans-serif";
    ctx.fillText(ss.label + " (" + ss.n + ")", cx, cy + 34);
  }
}

function updateWindRoseInfo(hour) {
  if (!hour) return;
  const bf = beaufort(hour.wind);
  const col = wrColor(hour.wind);

  const srcLabel = hour.isCurrent
    ? `<span class="wr-src wr-src-live">⚡ model · sada</span>`
    : `<span class="wr-src">📊 prognoza</span>`;

  document.getElementById("wrWindInfo").innerHTML =
    `<span class="wr-dot" style="background:${col.stroke}"></span>` +
    `<span class="wr-ik">Vjetar</span>` +
    `<span class="wr-iv">${ARROWS[dirTo8(hour.dir)]} ${windName(hour.dir, hour.wind)} · ${windDisplay(hour.wind)} ${windUnitLabel()} (udari ${windDisplay(hour.gust)}) · Bf ${bf.n} ${srcLabel}</span>`;

  const ss = hour.wave != null ? seaState(hour.wave) : null;
  document.getElementById("wrWaveInfo").innerHTML =
    `<span class="wr-dot" style="background:#1baf7a"></span>` +
    `<span class="wr-ik">Valovi</span>` +
    `<span class="wr-iv">${hour.wave != null ? hour.wave.toFixed(2) + " m" : "—"}${ss ? " · " + ss.label : ""}</span>`;

  document.getElementById("wrTempInfo").innerHTML =
    `<span class="wr-dot" style="background:#eb6834"></span>` +
    `<span class="wr-ik">Temperatura</span>` +
    `<span class="wr-iv">zrak ${hour.temp != null ? Math.round(hour.temp) + "°" : "—"} · more ${hour.sea != null ? Math.round(hour.sea) + "°" : "—"}</span>`;

  document.getElementById("wrRainInfo").innerHTML =
    `<span class="wr-dot" style="background:#5598e7"></span>` +
    `<span class="wr-ik">Oborina</span>` +
    `<span class="wr-iv">${(hour.precip || 0).toFixed(1)} mm · oblaci ${hour.cloud != null ? Math.round(hour.cloud) + "%" : "—"}</span>`;

  const pressEl = document.getElementById("wrPressInfo");
  if (pressEl && hour.pres != null) {
    const hours = state.mgHours || [];
    const idx = state.wrIdx || 0;
    const prevPres = idx > 0 && hours[idx - 1] ? hours[idx - 1].pres : null;
    let trendHtml = "";
    if (prevPres != null) {
      const diff = hour.pres - prevPres;
      let arrow, color;
      if (diff > 1) { arrow = "↑"; color = "#3a8fd4"; }
      else if (diff > 0.3) { arrow = "↗"; color = "#5cb5a0"; }
      else if (diff > -0.3) { arrow = "→"; color = "#90a4ae"; }
      else if (diff > -1) { arrow = "↘"; color = "#e9a040"; }
      else { arrow = "↓"; color = "#d05050"; }
      trendHtml = ` <span style="color:${color};font-weight:800">${arrow}</span>`;
    }
    pressEl.innerHTML =
      `<span class="wr-dot" style="background:#90a4ae"></span>` +
      `<span class="wr-ik">Tlak</span>` +
      `<span class="wr-iv">${Math.round(hour.pres)} hPa${trendHtml}</span>`;
    pressEl.style.display = "";
  } else if (pressEl) {
    pressEl.style.display = "none";
  }
}

function updateWindRoseTime(idx) {
  const hours = state.mgHours || [];
  if (!hours.length) return;
  idx = Math.max(0, Math.min(idx, hours.length - 1));
  state.wrIdx = idx;
  const h = hours[idx];
  const timeEl = document.getElementById("wrTime");
  if (timeEl && h) {
    const dn = KRAT_DAN[h.t.getDay()];
    timeEl.textContent = `${dn} ${h.t.getDate()}.${h.t.getMonth() + 1}. · ${String(h.hour).padStart(2, "0")}:00`;
  }
  const slider = document.getElementById("wrSlider");
  if (slider) { slider.max = hours.length - 1; slider.value = idx; }
  drawWindRose(h);
  updateWindRoseInfo(h);
}

function showWindRoseCurrent() {
  const cur = buildCurrentHour(state.wx);
  if (!cur) return;
  const hours = state.mgHours || [];
  const now = new Date();
  let di = hours.findIndex(h => h.t >= now);
  if (di < 0) di = 0;
  state.wrIdx = di;
  const slider = document.getElementById("wrSlider");
  if (slider) { slider.max = hours.length - 1; slider.value = di; }
  const timeEl = document.getElementById("wrTime");
  const ct = cur.t;
  if (timeEl) timeEl.textContent = `⚡ Sada · ${String(ct.getHours()).padStart(2, "0")}:${String(ct.getMinutes()).padStart(2, "0")}`;
  drawWindRose(cur);
  updateWindRoseInfo(cur);
}

async function wrResetToNow() {
  if (!state.wx) return;
  const btn = document.getElementById("wrTime");
  if (btn) btn.textContent = "⏳ Osvježavam…";
  await loadWeather(state.wx.lat, state.wx.lon, state.wx.name);
}

function wireWindRose() {
  const slider = document.getElementById("wrSlider");
  if (!slider) return;
  slider.addEventListener("input", () => updateWindRoseTime(+slider.value));
  document.getElementById("wrPrev").addEventListener("click", () => {
    updateWindRoseTime((state.wrIdx || 0) - 1);
  });
  document.getElementById("wrNext").addEventListener("click", () => {
    updateWindRoseTime((state.wrIdx || 0) + 1);
  });
  const canvas = document.getElementById("wrCanvas");
  canvas.addEventListener("click", e => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left - rect.width / 2;
    const y = e.clientY - rect.top - rect.height / 2;
    const dist = Math.sqrt(x * x + y * y);
    if (dist < rect.width * 0.18) wrResetToNow();
  });
  window.addEventListener("resize", () => {
    if (document.getElementById("tab-ruza").classList.contains("active"))
      drawWindRose(state.mgHours[state.wrIdx || 0]);
  });
}

function refreshWindRose() {
  const hours = state.mgHours || [];
  if (!hours.length) return;
  showWindRoseCurrent();
}

boot();

if ("serviceWorker" in navigator && !IS_NATIVE) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

