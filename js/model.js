// 侍其資本 SHAKYA CAPITAL｜債券動能 (DMFI) × 高收益信用利差 (Verdad) 動態輪動模擬器 — 核心定價與風控引擎 v2.0

const $ = (id) => document.getElementById(id);
const fmtPct = (v, d = 2) => (v >= 0 ? '+' : '') + v.toFixed(d) + '%';
const fmtWan = (v, d = 1) => (v >= 0 ? '+' : '') + v.toFixed(d) + ' 萬';

const DEFAULTS = {
  cap: 1000, rating: 'BB', tsy: 4.00, oas: 275, dur: 4.5, horizon: 10,
  dy: 0, doas: 0, fx: 0, hyoas: 380, defmult: 1.0, recov: 42,
  tbill: 4.50, mom_cred: 5.8, mom_tsy: 3.2,
  pon: false, pltv: 30, prate: 3.20, pcollat: false
};

const LIMITS = {
  cap: [50, 100000], tsy: [0, 15], oas: [0, 3500], dur: [0.25, 30], horizon: [3, 30],
  dy: [-300, 500], doas: [-250, 1500], fx: [-30, 30], hyoas: [150, 2000],
  defmult: [0, 5], recov: [0, 95], tbill: [0, 15], mom_cred: [-50, 50], mom_tsy: [-50, 50],
  pltv: [5, 60], prate: [0, 15]
};

const PARAM_IDS = Object.keys(DEFAULTS);
const MR_CALL = 130;
const MR_TARGET = 166.7;

let hmMode = 'ret';
let chartRatings = null, chartCurve = null, chartWealth = null, chartCashScale = null, chartCashYearly = null;

/**
 * 起始殖利率修正折現公式：(1 + Δy / (1 + y₀))^(-D) - 1
 * 對 BB / B / CCC 可贖回高收益債於大幅上漲時加入負凸性（Call Price Cap）壓縮。
 */
function exactBondPriceChange(deltaYieldDec, dur, startYieldDec = 0.04, isCallableHY = false) {
  if (dur <= 0) return 0;
  const denom = Math.max(0.005, 1 + Math.max(0, startYieldDec));
  const ratio = 1 + deltaYieldDec / denom;
  if (ratio <= 0.05) return -0.95;
  let chg = Math.pow(ratio, -dur) - 1;
  if (isCallableHY && chg > 0) {
    const callCap = 0.085; // 成熟高收益債約 108.5 贖回價天花板
    chg = callCap * (1 - Math.exp(-chg / callCap));
  }
  return chg;
}

function calcRatingOutcome(rKey, p) {
  const rc = RATING_CURVE[rKey];
  const isSelected = (rKey === p.rating);
  const oasBp = isSelected ? p.oas : rc.medianSpread;
  const dur = isSelected ? p.dur : rc.dur;
  const recov = isSelected ? (p.recov / 100) : rc.recovery;
  const isCallableHY = !!rc.callable;

  // 高風險信評對利差衝擊具非線性放大效應（對照不同信評時套用相對 Beta）
  const spreadBetaMap = { AAA_AA: 0.25, A: 0.45, BBB: 0.65, BB: 1.0, B: 1.35, CCC: 2.1 };
  const baseBeta = spreadBetaMap[p.rating] || 1.0;
  const effDoasBp = isSelected ? p.doas : (p.doas * (spreadBetaMap[rKey] / baseBeta));

  const y0Dec = Math.max(0, (p.tsy + oasBp / 100) / 100);
  const carryPct = p.tsy + (oasBp / 100);
  const dyDec = p.dy / 10000;
  const doasDec = effDoasBp / 10000;

  // 精確總價格變動拆解：Rate + Spread === Total(Δy + ΔOAS)，零交互項重複計算
  const rateChg = exactBondPriceChange(dyDec, dur, y0Dec, isCallableHY);
  const totalPriceChg = exactBondPriceChange(dyDec + doasDec, dur, y0Dec, isCallableHY);
  const spreadChg = totalPriceChg - rateChg;

  const ratePct = rateChg * 100;
  const spreadPct = spreadChg * 100;
  const defRatePct = rc.defaultRate * p.defmult;
  const defLossPct = -defRatePct * (1 - recov);

  // 美元計價未槓桿報酬與台幣匯率歸因
  const fxFactor = 1 + p.fx / 100;
  const usdPriceFactor = Math.max(0.05, 1 + (ratePct + spreadPct + defLossPct) / 100);
  const usdTotalFactor = Math.max(0.05, 1 + (carryPct + ratePct + spreadPct + defLossPct) / 100);
  const twdTotalFactor = usdTotalFactor * fxFactor;
  const fxPct = (twdTotalFactor - usdTotalFactor) * 100;
  const unlevRetPct = (twdTotalFactor - 1) * 100;

  // 槓桿與台灣不限用途質押維持率計算
  let levMult = 1.0, borrowCostPct = 0, netRetPct = unlevRetPct, mr = Infinity, mrBase = Infinity;
  if (p.pon && p.pltv > 0) {
    const ltvDec = p.pltv / 100;
    levMult = 1 + ltvDec; // 總持倉 = 自有本金 × (1 + ltvDec)
    borrowCostPct = -ltvDec * p.prate;
    netRetPct = Math.max(-100, unlevRetPct * levMult + borrowCostPct);
    const endPriceFactorTwd = Math.max(0.05, usdPriceFactor * fxFactor);
    const collatMult = p.pcollat ? levMult : 1.0;
    mrBase = (collatMult / ltvDec) * 100;
    mr = ((collatMult * endPriceFactorTwd) / ltvDec) * 100;
  }

  // 實質永續現金殖利率（配息 − 預期違約本金耗損 − 質押息，乘上匯率）
  const grossCashYieldPct = (carryPct * fxFactor) * levMult + borrowCostPct;
  const netSustainableYieldPct = ((carryPct + defLossPct) * fxFactor) * levMult + borrowCostPct;

  return {
    rKey, name: rc.name, oasBp, effDoasBp, dur, isCallableHY,
    carryPct, ratePct, spreadPct, defRatePct, defLossPct, fxPct, unlevRetPct,
    levMult, borrowCostPct, netRetPct, mr, mrBase,
    grossCashYieldPct, netSustainableYieldPct,
    pnlWan: p.cap * (netRetPct / 100)
  };
}

function readParams(writeBack = false) {
  const p = {};
  for (const id of PARAM_IDS) {
    const el = $(id);
    if (!el) { p[id] = DEFAULTS[id]; continue; }
    if (el.type === 'checkbox') { p[id] = el.checked; continue; }
    if (el.tagName === 'SELECT') { p[id] = RATING_CURVE[el.value] ? el.value : DEFAULTS[id]; continue; }
    let v = parseFloat(el.value);
    if (!Number.isFinite(v)) v = DEFAULTS[id];
    const lim = LIMITS[id];
    if (lim) v = Math.min(Math.max(v, lim[0]), lim[1]);
    if (writeBack && String(v) !== el.value) el.value = v;
    p[id] = v;
  }
  return p;
}

function evaluateDmfiDecision(p) {
  const tbill6M = p.tbill / 2;
  const creditGated = p.hyoas >= 430; // Verdad 430bp 10年中位數警戒濾網

  if (!creditGated && p.mom_cred >= p.mom_tsy && p.mom_cred > tbill6M) {
    return {
      mode: 'credit',
      action: '🔥 配置短中期信用債 (BB / 優質 IG)',
      sub: `相對強弱：信用債 (${p.mom_cred.toFixed(1)}%) ≥ 公債 (${p.mom_tsy.toFixed(1)}%) 且勝過國庫券半年 (+${tbill6M.toFixed(2)}%)，HY OAS < 430bp`,
      color: 'text-emerald-400',
      badgeCls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
      badgeText: '趨勢正向 (Risk-On)'
    };
  }
  if (p.mom_tsy > tbill6M) {
    const reason = creditGated
      ? `HY OAS (${p.hyoas}bp) ≥ 430bp 已封鎖信用債，公債動能 (+${p.mom_tsy.toFixed(1)}%) 強於國庫券 (+${tbill6M.toFixed(2)}%)`
      : `相對強弱：公債 (+${p.mom_tsy.toFixed(1)}%) 領先信用債 (${p.mom_cred.toFixed(1)}%) 且強於國庫券 (+${tbill6M.toFixed(2)}%)`;
    return {
      mode: 'treasury',
      action: '🏦 配置中短期美國公債 (Treasuries)',
      sub: reason,
      color: 'text-sky-300',
      badgeCls: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
      badgeText: creditGated ? '避險輪動公債 (Flight-to-Quality)' : '公債動能領先 (Defensive)'
    };
  }
  return {
    mode: 'tbill',
    action: '🛡️ 100% 轉入短期國庫券 (T-Bills)',
    sub: `合規債種動能皆低於國庫券半年門檻 (+${tbill6M.toFixed(2)}%)，啟動絕對動能防禦保護本金`,
    color: 'text-amber-300',
    badgeCls: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    badgeText: '絕對防禦 (Safe Harbor)'
  };
}

function updateUI(evt) {
  const p = readParams(evt && evt.type === 'change');
  try { localStorage.setItem('ai_bonds_v20_params', JSON.stringify(p)); } catch (_) {}

  $('l-cap').textContent = `${p.cap.toLocaleString()} 萬`;
  $('l-dy').textContent = `${p.dy >= 0 ? '+' : ''}${p.dy} bp`;
  $('l-doas').textContent = `${p.doas >= 0 ? '+' : ''}${p.doas} bp`;
  $('l-fx').textContent = `${p.fx >= 0 ? '+' : ''}${p.fx.toFixed(1)}%${p.fx < 0 ? '（台幣升值）' : p.fx > 0 ? '（台幣貶值）' : ''}`;
  $('l-hyoas').textContent = `${p.hyoas} bp (${(p.hyoas / 100).toFixed(2)}%)`;
  const initMr = p.pcollat ? Math.round(((1 + p.pltv / 100) / (p.pltv / 100)) * 100) : Math.round(10000 / p.pltv);
  $('l-pltv').textContent = `${p.pltv}% (初始維持率 ${initMr}%)`;
  $('pbox').classList.toggle('hidden', !p.pon);

  const cur = calcRatingOutcome(p.rating, p);
  const ytm = p.tsy + p.oas / 100;

  // Top 5 KPIs
  const annualNetRealCashWan = p.cap * (cur.netSustainableYieldPct / 100);
  const annualGrossCashWan = p.cap * (cur.grossCashYieldPct / 100);
  const monthlyRealCashYuan = Math.round((annualNetRealCashWan * 10000) / 12);
  $('k-ytm').textContent = `${ytm.toFixed(2)}% (實息 ${cur.netSustainableYieldPct.toFixed(2)}%)`;
  $('k-ytm').className = `text-lg font-black mono mt-1 ${cur.netSustainableYieldPct >= 2 ? 'text-emerald-400' : 'text-amber-300'}`;
  $('k-ytm-s').textContent = `票面年領 ${annualGrossCashWan.toFixed(1)}萬 → 扣違約實拿 ${annualNetRealCashWan.toFixed(1)}萬 (${monthlyRealCashYuan.toLocaleString()}元/月)`;

  $('k-ret').textContent = `${fmtPct(cur.netRetPct)} (${fmtWan(cur.pnlWan)})`;
  $('k-ret').className = `text-xl font-black mono mt-1 ${cur.netRetPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`;
  $('k-ret-s').textContent = p.pon
    ? `含 ${p.pltv}% 質押 (${cur.levMult.toFixed(2)}x)${p.fx !== 0 ? ` • 匯率 ${fmtPct(p.fx, 1)}` : ''}`
    : `無槓桿 1 年期台幣總報酬${p.fx !== 0 ? ` (含匯率 ${fmtPct(p.fx, 1)})` : ''}`;

  $('k-decomp').textContent = `利率 ${fmtPct(cur.ratePct, 1)} / 利差 ${fmtPct(cur.spreadPct, 1)}`;
  $('k-decomp').className = 'text-lg font-black mono mt-1 text-sky-300';
  $('k-decomp-s').textContent = `票息 +${cur.carryPct.toFixed(2)}% • 違約 ${cur.defLossPct.toFixed(2)}%${p.fx !== 0 ? ` • 匯率 ${fmtPct(cur.fxPct, 1)}` : ''}`;

  // Verdad 430bp 燈號
  const isDanger430 = p.hyoas >= 430;
  const isCrisis600 = p.hyoas >= 600;
  if (isCrisis600) {
    $('k-regime').textContent = `🚨 危機擴散 (${p.hyoas}bp)`;
    $('k-regime').className = 'text-xl font-black mono mt-1 text-rose-400';
    $('k-regime-s').textContent = `遠高於 430bp！防範非線性暴跌，右側回落前嚴禁抄底垃圾債`;
  } else if (isDanger430) {
    $('k-regime').textContent = `⚠️ 突破中位數 (${p.hyoas}bp)`;
    $('k-regime').className = 'text-xl font-black mono mt-1 text-amber-400';
    $('k-regime-s').textContent = `已越過 430bp 警戒線！歷史 -30% 股災 100% 發生在此區間`;
  } else {
    $('k-regime').textContent = `🟢 信用正常 (${p.hyoas}bp)`;
    $('k-regime').className = 'text-xl font-black mono mt-1 text-emerald-400';
    $('k-regime-s').textContent = `低於 10 年中位數 430bp，違約風險溫和，適合收息`;
  }

  // DMFI 雙動能決策
  const dmfi = evaluateDmfiDecision(p);
  $('k-dmfi').textContent = dmfi.action;
  $('k-dmfi').className = `text-base font-black mt-1 ${dmfi.color}`;
  $('k-dmfi-s').textContent = dmfi.sub;

  // 五因子對帳表（含匯率歸因）
  $('rating-badge').textContent = `${cur.name} • 存續期 ${cur.dur} 年${cur.isCallableHY ? ' (含可贖回負凸性)' : ''}`;
  const rows = [
    ['1. 票息收益因子 (Carry = 公債殖利率 + 信用利差)', fmtPct(cur.carryPct), fmtWan(p.cap * cur.carryPct / 100 * cur.levMult), 'text-emerald-400'],
    ['2. 公債利率價格因子 (Rate = 起始殖利率修正折現)', fmtPct(cur.ratePct), fmtWan(p.cap * cur.ratePct / 100 * cur.levMult), cur.ratePct >= 0 ? 'text-emerald-300' : 'text-rose-400'],
    ['3. 信用利差增量因子 (Spread = Total − Rate)', fmtPct(cur.spreadPct), fmtWan(p.cap * cur.spreadPct / 100 * cur.levMult), cur.spreadPct >= 0 ? 'text-emerald-300' : 'text-rose-400'],
    ['4. 預期違約本金耗損 (Default Rate × (1 − Recovery))', fmtPct(cur.defLossPct), fmtWan(p.cap * cur.defLossPct / 100 * cur.levMult), 'text-amber-400']
  ];
  if (p.fx !== 0) {
    rows.push([`5. 未避險美元匯率歸因 (USD/TWD ${fmtPct(p.fx, 1)})`, fmtPct(cur.fxPct), fmtWan(p.cap * cur.fxPct / 100 * cur.levMult), cur.fxPct >= 0 ? 'text-sky-300' : 'text-rose-400']);
  }
  if (p.pon) {
    rows.push([`質押融資利息成本 (成數 ${p.pltv}% @ ${p.prate.toFixed(2)}%)`, fmtPct(cur.borrowCostPct), fmtWan(p.cap * cur.borrowCostPct / 100), 'text-rose-300']);
  }
  rows.push(['📌 1 年期預期台幣淨總報酬 (Total Expected Return)', fmtPct(cur.netRetPct), fmtWan(cur.pnlWan), cur.netRetPct >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold']);

  $('decomp-rows').innerHTML = rows.map(r => `
    <div class="row items-center">
      <span class="text-slate-200">${r[0]}</span>
      <span class="text-right mono ${r[3]}">${r[1]}</span>
      <span class="text-right mono ${r[3]}">${r[2]}</span>
    </div>
  `).join('');

  // DMFI 與 430bp 診斷卡
  const tbill6M = p.tbill / 2;
  $('dmfi-badge').className = `badge ${dmfi.badgeCls}`;
  $('dmfi-badge').textContent = dmfi.badgeText;
  $('dmfi-info').innerHTML = `
    <div class="flex justify-between"><span>相對強弱比對 (6M)：</span><span class="mono text-white">信用債 ${p.mom_cred.toFixed(1)}% vs 公債 ${p.mom_tsy.toFixed(1)}%</span></div>
    <div class="flex justify-between"><span>絕對動能門檻 (3M T-Bill 半年)：</span><span class="mono text-emerald-300">+${tbill6M.toFixed(2)}% (年化 ${p.tbill.toFixed(2)}%)</span></div>
    <div class="flex justify-between"><span>Verdad 430bp 信用閘門：</span><span class="mono ${isDanger430 ? 'text-rose-300' : 'text-emerald-300'}">${isDanger430 ? '🔒 封鎖信用債 (僅許公債/國庫券)' : '🔓 開放信用債與公債輪動'}</span></div>
    <div class="flex justify-between"><span>Antonacci × Verdad 建議：</span><span class="font-bold ${dmfi.color}">${dmfi.action}</span></div>
    <div class="text-[11px] text-slate-400 pt-1 border-t border-slate-800">
      <b>邏輯校正：</b>當利差 ≥ 430bp 衰退爆發、信用債崩跌但公債受惠降息大漲時（如衰退避險情境），會自動轉入<b>中短期公債</b>吃降息紅利；僅當股債雙殺（如 2022 暴力升息）才 100% 撤入國庫券。
    </div>
  `;

  $('hy-badge').className = `badge ${isDanger430 ? 'bg-rose-500/15 text-rose-300 border-rose-500/30' : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'}`;
  $('hy-badge').textContent = isDanger430 ? `高於 430bp 警戒 (+${p.hyoas - 430}bp)` : `安全區間 (${p.hyoas}bp < 430bp)`;
  const mrText = p.pon
    ? `<span class="mono font-bold ${cur.mr < MR_CALL ? 'text-rose-400' : (cur.mr < MR_TARGET ? 'text-amber-400' : 'text-emerald-400')}">${cur.mr.toFixed(1)}% ${cur.mr < MR_CALL ? '(觸發追繳!)' : (cur.mr < MR_TARGET ? '(警戒)' : '(安全)')}</span>`
    : '<span class="text-slate-400">未啟用質押槓桿 (無斷頭風險)</span>';
  $('hy-info').innerHTML = `
    <div class="flex justify-between"><span>目前大盤 HY OAS：</span><span class="mono text-white">${p.hyoas} bps (10年中位數 430 bps)</span></div>
    <div class="flex justify-between"><span>當前信評 (${p.rating}) 衰退期中位數利差：</span><span class="mono text-amber-300">${RATING_CURVE[p.rating].recSpread} bps</span></div>
    <div class="flex justify-between"><span>質押擔保口徑 / 壓力維持率：</span>${p.pon ? `<span class="text-slate-400 text-[10px]">${p.pcollat ? '整戶併計' : '僅原始本金'} • </span>` : ''}${mrText}</div>
    <div class="text-[11px] text-slate-400 pt-1 border-t border-slate-800">
      <b>Verdad 風控鐵律：</b>利差突破 430bp 時切勿盲目加槓桿抄底 CCC/B 級債；應優先持有無違約風險之公債/國庫券或短存續期 BB 級債。
    </div>
  `;

  renderCharts(p);
  renderHeatmap(p);
  renderCashFlowSection(p, cur);
}

function renderCharts(p) {
  const rKeys = Object.keys(RATING_CURVE);
  const outcomes = rKeys.map(k => calcRatingOutcome(k, p));

  // Chart 1: 全信評四因子拆解與總報酬比較
  const ctx1 = $('chart-ratings').getContext('2d');
  if (chartRatings) chartRatings.destroy();
  const dsRatings = [
    { label: '票息收益 (Carry %)', data: outcomes.map(o => +o.carryPct.toFixed(2)), backgroundColor: 'rgba(52, 211, 153, 0.75)' },
    { label: '公債利率價格衝擊 (Rate %)', data: outcomes.map(o => +o.ratePct.toFixed(2)), backgroundColor: 'rgba(96, 165, 250, 0.75)' },
    { label: '信用利差價格衝擊 (Spread %)', data: outcomes.map(o => +o.spreadPct.toFixed(2)), backgroundColor: 'rgba(251, 191, 36, 0.75)' },
    { label: '違約本金損失 (Default %)', data: outcomes.map(o => +o.defLossPct.toFixed(2)), backgroundColor: 'rgba(248, 113, 113, 0.8)' }
  ];
  if (p.fx !== 0) {
    dsRatings.push({ label: '匯率效應 (FX %)', data: outcomes.map(o => +o.fxPct.toFixed(2)), backgroundColor: 'rgba(167, 139, 250, 0.75)' });
  }
  dsRatings.push({ type: 'line', label: '預期台幣總報酬 %', data: outcomes.map(o => +o.netRetPct.toFixed(2)), borderColor: '#ffffff', backgroundColor: '#ffffff', borderWidth: 2.5, pointRadius: 4 });

  chartRatings = new Chart(ctx1, {
    type: 'bar',
    data: { labels: rKeys.map(k => k === 'AAA_AA' ? 'AAA/AA' : k), datasets: dsRatings },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { labels: { color: '#cbd5e1', font: { size: 11 } } } },
      scales: {
        x: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(30,41,59,0.5)' } },
        y: { ticks: { color: '#94a3b8', callback: v => v + '%' }, grid: { color: 'rgba(30,41,59,0.5)' } }
      }
    }
  });

  // Chart 2: Verdad 5Y 利差曲線
  const ctx2 = $('chart-rating-curve').getContext('2d');
  if (chartCurve) chartCurve.destroy();
  chartCurve = new Chart(ctx2, {
    type: 'line',
    data: {
      labels: rKeys.map(k => k === 'AAA_AA' ? 'AAA/AA' : k),
      datasets: [
        { label: '1996-2023 歷史中位數利差 (bp)', data: rKeys.map(k => RATING_CURVE[k].medianSpread), borderColor: '#34d399', borderWidth: 2.5, tension: 0.25 },
        { label: 'NBER 經濟衰退期中位數利差 (bp)', data: rKeys.map(k => RATING_CURVE[k].recSpread), borderColor: '#f87171', borderDash: [5, 5], borderWidth: 2.5, tension: 0.25 },
        { label: '當前模擬情境利差 (bp)', data: outcomes.map(o => Math.max(20, Math.round(o.oasBp + o.effDoasBp))), borderColor: '#60a5fa', backgroundColor: 'rgba(96,165,250,0.15)', fill: true, borderWidth: 3, pointRadius: 5, tension: 0.25 }
      ]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: {
        title: { display: true, text: 'Verdad 5Y 各信評利差曲線：正常中位數 vs. NBER 衰退期 vs. 當前情境 (單位: bps)', color: '#e2e8f0', font: { size: 12 } },
        legend: { labels: { color: '#cbd5e1', font: { size: 11 } } }
      },
      scales: {
        x: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(30,41,59,0.5)' } },
        y: { ticks: { color: '#94a3b8', callback: v => v + ' bp' }, grid: { color: 'rgba(30,41,59,0.5)' } }
      }
    }
  });

  // Chart 3: 參數驅動四策略多週期淨值推演（消除硬編碼 9.1% 與上帝視角，納入切換滯後與交易磨損）
  const years = Math.max(3, Math.min(30, Math.round(p.horizon || 10)));
  const labels = Array.from({ length: years + 1 }, (_, i) => `第${i}年`);
  const curOut = calcRatingOutcome(p.rating, p);
  const tsy5Out = calcRatingOutcome('AAA_AA', { ...p, rating: 'AAA_AA', oas: 0, dur: 5.0, doas: 0, recov: 60, pon: false });
  const bbNormYield = (p.tsy + RATING_CURVE.BB.medianSpread / 100 - RATING_CURVE.BB.defaultRate * (1 - RATING_CURVE.BB.recovery)) / 100;
  const tbillDec = p.tbill / 100;
  const tsyPostShockDec = Math.max(0.01, (p.tsy + p.dy / 100) / 100);
  const dmfiFriction = 0.008; // 每年 80bp 動能切換滯後與換倉交易摩擦

  const wDmfi = [p.cap], wVerdad = [p.cap], wCur = [p.cap], wLong = [p.cap];

  for (let y = 1; y <= years; y++) {
    const isShockYr = (y === 1);
    const isCreditCycle = (!isShockYr && y % 5 === 0); // 每 5 年模擬一次輕度信用利差擴張循環 (+150bp)

    // 1. DMFI 雙動能（非上帝視角：衝擊年先承受 35% 滯後回撤才完成切換至最佳防禦標的，常態年錨定當前殖利率結構而非寫死 9.1%）
    let rDmfi;
    if (isShockYr) {
      const safeFloor = Math.max(tbillDec, tsy5Out.unlevRetPct / 100);
      const rawBond = curOut.unlevRetPct / 100;
      rDmfi = rawBond < safeFloor
        ? (0.35 * rawBond + 0.65 * safeFloor - dmfiFriction)
        : (rawBond - dmfiFriction);
    } else if (isCreditCycle) {
      // 信用擴張年：切換至公債/國庫券，扣除動能切換磨損
      rDmfi = Math.max(tbillDec, tsyPostShockDec + 0.015) - dmfiFriction;
    } else {
      // 常態年：中短天期強勢債種淨殖利率 + 些微動能選債溢酬，扣除換倉摩擦
      rDmfi = Math.max(tbillDec, bbNormYield + 0.007) - dmfiFriction;
    }
    wDmfi.push(Math.max(0, +(wDmfi[y - 1] * (1 + rDmfi)).toFixed(1)));

    // 2. Verdad 430bp 風控策略（HY OAS >= 430bp 時鎖住信用債改抱中短公債，避免信用違約潮但仍承擔公債利率波動）
    let rVerdad;
    if (isShockYr) {
      rVerdad = (p.hyoas >= 430)
        ? (0.25 * (curOut.unlevRetPct / 100) + 0.75 * (tsy5Out.unlevRetPct / 100) - 0.004)
        : (curOut.unlevRetPct / 100);
    } else if (isCreditCycle) {
      rVerdad = tsyPostShockDec + 0.008 - 0.004;
    } else {
      rVerdad = bbNormYield;
    }
    wVerdad.push(Math.max(0, +(wVerdad[y - 1] * (1 + rVerdad)).toFixed(1)));

    // 3. 當前設定靜態債券部位（常態年真實扣除預期違約率，且信用循環年承受該評級相對利差擴大）
    const rcCur = RATING_CURVE[p.rating];
    const normalNetYield = (p.tsy + p.dy / 100 + p.oas / 100 - rcCur.defaultRate * p.defmult * (1 - p.recov / 100)) / 100;
    const cycleSpreadDrag = exactBondPriceChange((rcCur.recSpread - rcCur.medianSpread) * 0.4 / 10000, p.dur, Math.max(0.01, normalNetYield), rcCur.callable);
    const unlevNorm = isCreditCycle ? (normalNetYield + cycleSpreadDrag) : normalNetYield;
    const rCur = isShockYr
      ? (curOut.netRetPct / 100)
      : (p.pon ? Math.max(-1, unlevNorm * curOut.levMult + curOut.borrowCostPct / 100) : unlevNorm);
    wCur.push(Math.max(0, +(wCur[y - 1] * (1 + rCur)).toFixed(1)));

    // 4. 傳統死抱 20Y 長天期公債（Duration 16.5Y，起始殖利率修正折現 + 匯率）
    const longShockUsd = exactBondPriceChange(p.dy / 10000, 16.5, p.tsy / 100, false) + (p.tsy / 100);
    const longShockTwd = (1 + longShockUsd) * (1 + p.fx / 100) - 1;
    const rLong = isShockYr ? longShockTwd : (isCreditCycle ? tsyPostShockDec + 0.03 : tsyPostShockDec);
    wLong.push(Math.max(0, +(wLong[y - 1] * (1 + rLong)).toFixed(1)));
  }

  const ctx3 = $('chart-wealth').getContext('2d');
  if (chartWealth) chartWealth.destroy();
  chartWealth = new Chart(ctx3, {
    type: 'line',
    data: {
      labels,
      datasets: [
        { label: 'DMFI 雙動能動態輪動 (含切換滯後與摩擦)', data: wDmfi, borderColor: '#34d399', backgroundColor: 'rgba(52,211,153,0.08)', fill: true, borderWidth: 2.8, tension: 0.2 },
        { label: 'Verdad 430bp 利差風控策略 (BB ↔ 中短公債)', data: wVerdad, borderColor: '#a78bfa', borderWidth: 2.2, tension: 0.2 },
        { label: `當前靜態部位 (${p.rating} • ${p.dur}Y${p.pon ? ` • 質押${p.pltv}%` : ''})`, data: wCur, borderColor: '#60a5fa', borderWidth: 2.2, tension: 0.2 },
        { label: '傳統死抱 20Y 長天期公債 (Duration 16.5Y)', data: wLong, borderColor: '#f59e0b', borderDash: [4, 4], borderWidth: 2, tension: 0.2 }
      ]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { labels: { color: '#cbd5e1', font: { size: 10.5 } } } },
      scales: {
        x: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(30,41,59,0.5)' } },
        y: { ticks: { color: '#94a3b8', callback: v => v + '萬' }, grid: { color: 'rgba(30,41,59,0.5)' } }
      }
    }
  });
}

function renderHeatmap(p) {
  const dyList = [-150, -100, -50, 0, 50, 100, 150, 200, 250];
  const doasList = [-100, -50, 0, 100, 200, 350, 500];

  let html = `<table class="w-full text-[11px] mono border-collapse"><thead><tr>
    <th class="p-1.5 border border-slate-800 bg-slate-900 text-slate-400">ΔOAS \\ Δ公債y</th>
    ${dyList.map(dy => `<th class="p-1.5 border border-slate-800 bg-slate-900 text-slate-300">${dy >= 0 ? '+' : ''}${dy}bp</th>`).join('')}
  </tr></thead><tbody>`;

  doasList.forEach(doas => {
    html += `<tr><th class="p-1.5 border border-slate-800 bg-slate-900 text-slate-300 text-left">利差 ${doas >= 0 ? '+' : ''}${doas}bp</th>`;
    dyList.forEach(dy => {
      const simP = { ...p, dy, doas };
      const out = calcRatingOutcome(p.rating, simP);
      const isCur = (dy === p.dy && doas === p.doas);
      let cellText = '', bgCls = '';

      if (hmMode === 'ret') {
        cellText = fmtPct(out.netRetPct, 1);
        bgCls = out.netRetPct >= 6 ? 'bg-emerald-950/80 text-emerald-300' :
                (out.netRetPct >= 0 ? 'bg-emerald-950/35 text-emerald-200' :
                (out.netRetPct >= -8 ? 'bg-amber-950/50 text-amber-300' : 'bg-rose-950/75 text-rose-300'));
      } else if (hmMode === 'pnl') {
        cellText = fmtWan(out.pnlWan, 0);
        bgCls = out.pnlWan >= 0 ? 'bg-emerald-950/50 text-emerald-300' : 'bg-rose-950/65 text-rose-300';
      } else {
        if (!p.pon) {
          cellText = '無槓桿';
          bgCls = 'bg-slate-900 text-slate-400';
        } else {
          cellText = `${out.mr.toFixed(0)}%`;
          bgCls = out.mr >= MR_TARGET ? 'bg-emerald-950/60 text-emerald-300' :
                  (out.mr >= MR_CALL ? 'bg-amber-950/65 text-amber-300' : 'bg-rose-950/80 text-rose-300 font-bold');
        }
      }

      const ring = isCur ? 'ring-2 ring-blue-400 font-black' : '';
      html += `<td class="p-1.5 border border-slate-800 text-center cursor-pointer hover:opacity-80 ${bgCls} ${ring}"
                onclick="applyHeatCell(${dy}, ${doas})">${cellText}</td>`;
    });
    html += `</tr>`;
  });
  html += `</tbody></table>`;
  $('hm-wrap').innerHTML = html;
}

window.applyHeatCell = function(dy, doas) {
  $('dy').value = dy;
  $('doas').value = doas;
  updateUI();
};

window.applyCap = function(capVal) {
  $('cap').value = capVal;
  document.querySelectorAll('.cap-quick').forEach(b => {
    const isMatch = (+b.getAttribute('data-cap') === +capVal);
    b.classList.toggle('border-amber-500/60', isMatch);
    b.classList.toggle('text-amber-300', isMatch);
  });
  updateUI();
};

function renderCashFlowSection(p, cur) {
  const levMult = cur.levMult;
  const fxFactor = 1 + p.fx / 100;
  const tsyYieldPct = p.tsy * fxFactor * levMult;
  const oasYieldPct = (p.oas / 100) * fxFactor * levMult;
  const defDragPct = cur.defLossPct * fxFactor * levMult; // <= 0
  const pledgeCostPct = cur.borrowCostPct; // <= 0
  const grossCashYieldPct = tsyYieldPct + oasYieldPct + pledgeCostPct;
  const netRealYieldPct = grossCashYieldPct + defDragPct; // 扣預期違約本金損失後實質永續殖利率

  const calcForCap = (capWan) => {
    const posWan = capWan * levMult;
    const tsyWan = capWan * (tsyYieldPct / 100);
    const oasWan = capWan * (oasYieldPct / 100);
    const defWan = capWan * (defDragPct / 100);
    const pledgeWan = capWan * (pledgeCostPct / 100);
    const grossAnnualWan = capWan * (grossCashYieldPct / 100);
    const netAnnualWan = capWan * (netRealYieldPct / 100);
    const netMonthlyYuan = Math.round((netAnnualWan * 10000) / 12);
    const tenYrRealWan = netAnnualWan * 10;
    return { capWan, posWan, tsyWan, oasWan, defWan, pledgeWan, grossAnnualWan, netAnnualWan, netMonthlyYuan, tenYrRealWan };
  };

  const curCF = calcForCap(p.cap);
  const years = Math.max(3, Math.min(30, Math.round(p.horizon || 10)));

  // 扣違約後真實再投入複利 (DRIP After Default)
  const rReinvest = Math.max(-0.5, netRealYieldPct / 100);
  const dripEndCap = p.cap * Math.pow(1 + rReinvest, years);
  const dripTotalGainWan = dripEndCap - p.cap;
  const dripFinalYrCashWan = dripEndCap * rReinvest;

  // Yield Trap 警示條（當預期違約損失 >= 2%/年 時亮起）
  const ytWarn = $('yield-trap-warn');
  if (ytWarn) {
    const isTrap = Math.abs(defDragPct) >= 2.0;
    ytWarn.classList.toggle('hidden', !isTrap);
    if (isTrap) {
      ytWarn.innerHTML = `<b>⚠️ 高息陷阱警示（Yield Trap 校正）：</b>目前選擇 <b>${p.rating}</b> 級債券，票面現金配息率雖高達 <b>${grossCashYieldPct.toFixed(2)}%</b>（${curCF.grossAnnualWan.toFixed(1)} 萬/年），但歷史預期違約本金耗損達 <b>${defDragPct.toFixed(2)}%/年</b>（${curCF.defWan.toFixed(1)} 萬/年），扣除違約損失後實質永續現金收益率僅剩 <b>${netRealYieldPct.toFixed(2)}%</b>（${curCF.netAnnualWan.toFixed(1)} 萬/年）！`;
    }
  }

  // 更新 4 張 KPI 卡
  $('cf-cap').textContent = `${p.cap.toLocaleString()} 萬`;
  $('cf-cap-s').textContent = p.pon
    ? `含 ${p.pltv}% 質押 → 總持倉 ${curCF.posWan.toFixed(0)} 萬`
    : `無槓桿現股持倉 ${p.cap.toLocaleString()} 萬 (${p.rating})`;

  $('cf-annual').textContent = `${curCF.netAnnualWan.toFixed(2)} 萬 / 年`;
  $('cf-annual').className = `text-lg font-black mono mt-0.5 ${curCF.netAnnualWan >= 0 ? 'text-emerald-400' : 'text-rose-400'}`;
  $('cf-annual-s').textContent = `實質殖利率 ${netRealYieldPct.toFixed(2)}% (票面 ${curCF.grossAnnualWan.toFixed(1)}萬 − 違約 ${Math.abs(curCF.defWan).toFixed(1)}萬)`;

  $('cf-monthly').textContent = `${curCF.netMonthlyYuan.toLocaleString()} 元 / 月`;
  $('cf-monthly').className = `text-lg font-black mono mt-0.5 ${curCF.netMonthlyYuan >= 0 ? 'text-amber-400' : 'text-rose-400'}`;
  $('cf-monthly-s').textContent = `票面月配 ${Math.round(curCF.grossAnnualWan * 10000 / 12).toLocaleString()} 元 • 扣違約實質日領 ${Math.round(curCF.netAnnualWan * 10000 / 365).toLocaleString()} 元`;

  $('cf-10y').textContent = `單利 ${(curCF.netAnnualWan * years).toFixed(1)} 萬 / 複利 ${dripTotalGainWan >= 0 ? '+' : ''}${dripTotalGainWan.toFixed(1)} 萬`;
  $('cf-10y-s').textContent = `${years}年扣違約實質回本率 ${((curCF.netAnnualWan * years / p.cap) * 100).toFixed(1)}% • 第${years}年複利年息 ${dripFinalYrCashWan.toFixed(1)}萬`;

  $('cf-table-tag').textContent = `${RATING_CURVE[p.rating].name} • 票面 ${(p.tsy + p.oas / 100).toFixed(2)}% • 扣違約實質 ${netRealYieldPct.toFixed(2)}%${p.pon ? ` • 質押 ${p.pltv}%` : ' • 無槓桿'}`;

  const baseCaps = [100, 300, 500, 800, 1000, 1500, 2000, 3000, 5000];
  if (!baseCaps.includes(p.cap)) {
    baseCaps.push(p.cap);
    baseCaps.sort((a, b) => a - b);
  }
  const scaleData = baseCaps.map(c => calcForCap(c));

  // Chart A: 投入多少錢 -> 每年實拿淨現金（扣違約本金耗損）
  const ctxScale = $('chart-cash-scale').getContext('2d');
  if (chartCashScale) chartCashScale.destroy();
  const datasetsScale = [
    {
      label: '公債基準配息 (萬/年)',
      data: scaleData.map(d => +d.tsyWan.toFixed(2)),
      backgroundColor: scaleData.map(d => d.capWan === p.cap ? 'rgba(56, 189, 248, 0.95)' : 'rgba(56, 189, 248, 0.65)'),
      stack: 'cash'
    },
    {
      label: '信用利差配息 (萬/年)',
      data: scaleData.map(d => +d.oasWan.toFixed(2)),
      backgroundColor: scaleData.map(d => d.capWan === p.cap ? 'rgba(52, 211, 153, 0.95)' : 'rgba(52, 211, 153, 0.65)'),
      stack: 'cash'
    },
    {
      label: '預期違約本金耗損 (萬/年)',
      data: scaleData.map(d => +d.defWan.toFixed(2)),
      backgroundColor: 'rgba(251, 146, 60, 0.85)',
      stack: 'cash'
    }
  ];
  if (p.pon) {
    datasetsScale.push({
      label: '質押借款利息扣除 (萬/年)',
      data: scaleData.map(d => +d.pledgeWan.toFixed(2)),
      backgroundColor: 'rgba(248, 113, 113, 0.85)',
      stack: 'cash'
    });
  }
  datasetsScale.push({
    type: 'line',
    label: '扣違約後實質淨現金 (萬/年)',
    data: scaleData.map(d => +d.netAnnualWan.toFixed(2)),
    borderColor: '#fbbf24',
    backgroundColor: '#fbbf24',
    borderWidth: 2.5,
    pointRadius: scaleData.map(d => d.capWan === p.cap ? 7 : 4),
    pointBackgroundColor: scaleData.map(d => d.capWan === p.cap ? '#ffffff' : '#fbbf24')
  });

  chartCashScale = new Chart(ctxScale, {
    type: 'bar',
    data: {
      labels: scaleData.map(d => d.capWan === p.cap ? `★ ${d.capWan.toLocaleString()}萬` : `${d.capWan.toLocaleString()}萬`),
      datasets: datasetsScale
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      onClick: (evt, elements) => {
        if (elements && elements.length > 0) window.applyCap(scaleData[elements[0].index].capWan);
      },
      plugins: {
        legend: { labels: { color: '#cbd5e1', font: { size: 10.5 } } },
        tooltip: {
          callbacks: {
            afterBody: (items) => {
              const d = scaleData[items[0].dataIndex];
              return [
                `─────────────────`,
                `票面現金流: ${d.grossAnnualWan.toFixed(2)} 萬/年`,
                `預期違約耗損: ${d.defWan.toFixed(2)} 萬/年`,
                `實質永續淨現金: ${d.netAnnualWan.toFixed(2)} 萬/年`,
                `折合實質月領: ${d.netMonthlyYuan.toLocaleString()} 元/月`
              ];
            }
          }
        }
      },
      scales: {
        x: { stacked: true, ticks: { color: '#e2e8f0', font: { weight: 'bold' } }, grid: { color: 'rgba(30,41,59,0.5)' } },
        y: { stacked: true, ticks: { color: '#94a3b8', callback: v => v + '萬/年' }, grid: { color: 'rgba(30,41,59,0.5)' } }
      }
    }
  });

  // Chart B: 第 1 ~ N 年逐年實質領現 vs 再投入滾雪球
  const yrLabels = Array.from({ length: years }, (_, i) => `第${i + 1}年`);
  const simpleAnnualArr = [], dripAnnualArr = [], cumSimpleArr = [];

  for (let y = 1; y <= years; y++) {
    simpleAnnualArr.push(+curCF.netAnnualWan.toFixed(2));
    cumSimpleArr.push(+(curCF.netAnnualWan * y).toFixed(1));
    const dripCashYr = p.cap * Math.pow(1 + rReinvest, y - 1) * rReinvest;
    dripAnnualArr.push(+dripCashYr.toFixed(2));
  }

  const ctxYearly = $('chart-cash-yearly').getContext('2d');
  if (chartCashYearly) chartCashYearly.destroy();
  chartCashYearly = new Chart(ctxYearly, {
    type: 'bar',
    data: {
      labels: yrLabels,
      datasets: [
        { label: '當年實質淨現金：領出花用 (萬/年)', data: simpleAnnualArr, backgroundColor: 'rgba(52, 211, 153, 0.75)', yAxisID: 'y' },
        { label: '當年實質淨現金：扣違約再投入滾雪球 (萬/年)', data: dripAnnualArr, backgroundColor: 'rgba(96, 165, 250, 0.75)', yAxisID: 'y' },
        { type: 'line', label: '累積已領回口袋實質現金 (萬元，右軸)', data: cumSimpleArr, borderColor: '#fbbf24', backgroundColor: 'rgba(251, 191, 36, 0.15)', fill: true, borderWidth: 2.5, tension: 0.2, yAxisID: 'y1' }
      ]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { labels: { color: '#cbd5e1', font: { size: 10.5 } } } },
      scales: {
        x: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(30,41,59,0.5)' } },
        y: { type: 'linear', position: 'left', title: { display: true, text: '當年實質淨現金 (萬/年)', color: '#34d399', font: { size: 11 } }, ticks: { color: '#94a3b8', callback: v => v + '萬' }, grid: { color: 'rgba(30,41,59,0.5)' } },
        y1: { type: 'linear', position: 'right', title: { display: true, text: '累積實質現金 (萬)', color: '#fbbf24', font: { size: 11 } }, ticks: { color: '#fbbf24', callback: v => v + '萬' }, grid: { drawOnChartArea: false } }
      }
    }
  });

  // 速查表（明確列出「預期違約耗損」與「實質永續淨現金」）
  $('cash-scale-body').innerHTML = scaleData.map(d => {
    const isCur = (d.capWan === p.cap);
    const rowCls = isCur ? 'bg-amber-500/15 font-bold' : 'hover:bg-slate-900/60';
    return `<tr class="${rowCls} cursor-pointer" onclick="applyCap(${d.capWan})">
      <td class="mono ${isCur ? 'text-amber-300 font-black' : 'text-white'}">${isCur ? '★ ' : ''}${d.capWan.toLocaleString()} 萬</td>
      <td class="text-right mono text-slate-300">${d.posWan.toFixed(0)} 萬</td>
      <td class="text-right mono text-sky-300">+${d.tsyWan.toFixed(2)} 萬</td>
      <td class="text-right mono text-emerald-300">+${d.oasWan.toFixed(2)} 萬</td>
      <td class="text-right mono text-orange-300">${d.defWan.toFixed(2)} 萬</td>
      <td class="text-right mono text-rose-300">${p.pon ? d.pledgeWan.toFixed(2) + ' 萬' : '0.00 萬'}</td>
      <td class="text-right mono ${d.netAnnualWan >= 0 ? 'text-amber-300' : 'text-rose-400'} font-black">${d.netAnnualWan.toFixed(2)} 萬/年</td>
      <td class="text-right mono ${d.netMonthlyYuan >= 0 ? 'text-amber-200' : 'text-rose-400'} font-bold">${d.netMonthlyYuan.toLocaleString()} 元/月</td>
      <td class="text-right mono text-indigo-300">${d.tenYrRealWan.toFixed(1)} 萬</td>
    </tr>`;
  }).join('');
}

function renderStaticTables() {
  $('verdad-430-body').innerHTML = VERDAD_430_EVENTS.map(r => `
    <tr>
      <td class="font-bold text-white">${r.asset}</td>
      <td class="text-right mono text-emerald-400">${r.retreatAvg}</td>
      <td class="text-right mono text-amber-400">${r.widenAvg}</td>
      <td class="text-right mono text-rose-400 font-bold">${r.widenBottom20}</td>
      <td class="text-right mono text-slate-300">${r.maxDD}</td>
      <td class="text-slate-300">${r.action}</td>
    </tr>
  `).join('');

  $('antonacci-body').innerHTML = ANTONACCI_STATS.map(r => `
    <tr>
      <td class="font-bold text-white">${r.metric}</td>
      <td class="text-right mono text-emerald-400 font-bold">${r.dmfi}</td>
      <td class="text-right mono text-blue-300">${r.sp500}</td>
      <td class="text-right mono text-amber-300">${r.longBond}</td>
      <td class="text-slate-300">${r.note}</td>
    </tr>
  `).join('');

  $('ref-cards').innerHTML = REF_LINKS.map(r => `
    <div class="p-3.5 rounded-lg border border-slate-800 bg-slate-900/70 space-y-2 flex flex-col justify-between">
      <div class="space-y-1.5">
        <div class="flex justify-between items-center gap-2">
          <span class="badge bg-indigo-500/15 text-indigo-300 border-indigo-500/30">${r.tag}</span>
          <span class="text-[11px] text-slate-400">${r.author}</span>
        </div>
        <div class="text-xs font-bold text-white">${r.title}</div>
        <p class="text-[11px] text-slate-300 leading-relaxed">${r.summary}</p>
      </div>
      <a href="${r.url}" target="_blank" rel="noopener" class="inline-flex items-center gap-1 text-[11px] text-blue-400 hover:underline pt-1 font-semibold">
        🔗 開啟原始研究文獻 (${r.url.replace('https://', '').split('/')[0]})
      </a>
    </div>
  `).join('');

  const badgeMap = {
    academic: ['實證研究', 'text-emerald-300 border-emerald-600/40'],
    official: ['官方數據', 'text-sky-300 border-sky-600/40'],
    practice: ['機構實務', 'text-amber-300 border-amber-600/40'],
    model:    ['量化模型', 'text-purple-300 border-purple-600/40']
  };
  $('src-body').innerHTML = SOURCES.map((s, idx) => {
    const [label, cls] = badgeMap[s[3]] || ['文獻', 'text-slate-300'];
    const links = s[2].map(l => `<a href="${l[1]}" target="_blank" rel="noopener" class="text-blue-400 hover:underline block">${l[0]} ↗</a>`).join('');
    return `<tr>
      <td class="mono text-slate-500">${idx + 1}</td>
      <td class="font-bold text-white">${s[0]}</td>
      <td class="text-slate-300">${s[1]}</td>
      <td>${links}</td>
      <td><span class="badge ${cls}">${label}</span></td>
    </tr>`;
  }).join('');
}

function restoreSavedParams() {
  const qs = new URLSearchParams(location.search);
  let loaded = false;
  if (qs.has('rating') || qs.has('cap')) {
    PARAM_IDS.forEach(id => {
      if (!qs.has(id)) return;
      const el = $(id); if (!el) return;
      if (el.type === 'checkbox') el.checked = qs.get(id) === '1' || qs.get(id) === 'true';
      else el.value = qs.get(id);
      loaded = true;
    });
  }
  if (!loaded) {
    try {
      const saved = JSON.parse(localStorage.getItem('ai_bonds_v20_params') || 'null');
      if (saved && typeof saved === 'object') {
        PARAM_IDS.forEach(id => {
          if (!(id in saved)) return;
          const el = $(id); if (!el) return;
          if (el.type === 'checkbox') el.checked = !!saved[id];
          else el.value = saved[id];
        });
      }
    } catch (_) {}
  }
}

function bindEvents() {
  PARAM_IDS.forEach(id => {
    if (id === 'rating') return;
    const el = $(id);
    if (el) {
      el.addEventListener('input', updateUI);
      el.addEventListener('change', updateUI);
    }
  });

  // 信評切換自動帶入該信評歷史中位數參數
  $('rating').addEventListener('change', () => {
    const rc = RATING_CURVE[$('rating').value];
    if (rc) {
      $('oas').value = rc.medianSpread;
      $('dur').value = rc.dur;
      $('recov').value = Math.round(rc.recovery * 100);
    }
    updateUI();
  });

  // 預設情境按鈕（同步更新對應評級之 recov，杜絕跨情境參數汙染）
  document.querySelectorAll('[data-scn]').forEach(btn => {
    btn.addEventListener('click', () => {
      const scn = btn.getAttribute('data-scn');
      if (scn === 'sweet') {
        $('rating').value = 'BB';
        $('tsy').value = 4.00; $('oas').value = 250; $('dur').value = 3.5; $('recov').value = Math.round(RATING_CURVE.BB.recovery * 100);
        $('dy').value = 0; $('doas').value = 0; $('fx').value = 0; $('hyoas').value = 380;
        $('defmult').value = 1.0; $('mom_cred').value = 5.8; $('mom_tsy').value = 3.2;
      } else if (scn === 'y2022') {
        $('dy').value = 225; $('doas').value = 40; $('fx').value = 12; $('hyoas').value = 460;
        $('defmult').value = 1.0; $('mom_cred').value = -6.5; $('mom_tsy').value = -9.2;
      } else if (scn === 'cross430') {
        $('dy').value = 25; $('doas').value = 80; $('fx').value = 0; $('hyoas').value = 450;
        $('defmult').value = 1.25; $('mom_cred').value = 1.2; $('mom_tsy').value = 2.8;
      } else if (scn === 'recession') {
        const rc = RATING_CURVE[$('rating').value] || RATING_CURVE.BB;
        $('dy').value = -75; $('doas').value = rc.recSpread - rc.medianSpread; $('fx').value = 3; $('hyoas').value = 850;
        $('defmult').value = 2.5; $('mom_cred').value = -8.0; $('mom_tsy').value = 6.5;
      } else if (scn === 'flight') {
        $('rating').value = 'AAA_AA';
        $('oas').value = 55; $('dur').value = 7.5; $('recov').value = Math.round(RATING_CURVE.AAA_AA.recovery * 100);
        $('dy').value = -150; $('doas').value = 15; $('fx').value = -5; $('hyoas').value = 780;
        $('defmult').value = 2.0; $('mom_cred').value = -9.5; $('mom_tsy').value = 8.4;
      }
      updateUI();
    });
  });

  // 熱力圖切換
  document.querySelectorAll('.hm-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.hm-btn').forEach(b => b.classList.remove('border-blue-500', 'text-blue-300'));
      btn.classList.add('border-blue-500', 'text-blue-300');
      hmMode = btn.getAttribute('data-hm');
      updateUI();
    });
  });

  // 快速切換本金按鈕
  document.querySelectorAll('.cap-quick').forEach(btn => {
    btn.addEventListener('click', () => window.applyCap(+btn.getAttribute('data-cap')));
  });

  // 分享試算連結
  const shareBtn = $('btn-share');
  if (shareBtn) {
    shareBtn.addEventListener('click', () => {
      const p = readParams(true);
      const qs = new URLSearchParams();
      PARAM_IDS.forEach(id => qs.set(id, typeof p[id] === 'boolean' ? (p[id] ? '1' : '0') : p[id]));
      const baseUrl = location.href.split('?')[0].split('#')[0];
      const url = `${baseUrl}?${qs.toString()}`;
      try { history.replaceState(null, '', `?${qs.toString()}`); } catch (_) {}
      const done = () => {
        const orig = shareBtn.innerHTML;
        shareBtn.innerHTML = '✅ 已複製連結';
        setTimeout(() => { shareBtn.innerHTML = orig; if (window.lucide) lucide.createIcons(); }, 1800);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(done).catch(() => {
          const ta = document.createElement('textarea'); ta.value = url; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta); done();
        });
      } else {
        const ta = document.createElement('textarea'); ta.value = url; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta); done();
      }
    });
  }

  // 重設按鈕
  $('btn-reset').addEventListener('click', () => {
    try { localStorage.removeItem('ai_bonds_v20_params'); } catch (_) {}
    try { if (location.search) history.replaceState(null, '', location.pathname); } catch (_) {}
    PARAM_IDS.forEach(k => {
      const el = $(k);
      if (!el) return;
      if (el.type === 'checkbox') el.checked = DEFAULTS[k];
      else el.value = DEFAULTS[k];
    });
    updateUI();
  });
}

document.addEventListener('DOMContentLoaded', () => {
  if (window.lucide) lucide.createIcons();
  renderStaticTables();
  restoreSavedParams();
  bindEvents();
  updateUI();
});
