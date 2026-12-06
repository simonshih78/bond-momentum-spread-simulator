// 侍其資本 SHAKYA CAPITAL｜債券動能 × 信用利差動態輪動模擬器 v2.0 — 研究文獻與數據來源證明 Dashboard（核對日 2026-12-07）

const REF_LINKS = [
  {
    title: 'How Bonds Can Outperform Stocks Long Term (Optimal Momentum)',
    author: 'Gary Antonacci（Dual Momentum 創始人）',
    url: 'https://www.optimalmomentum.com/how-bonds-can-outperform-stocks/',
    tag: '雙動能輪動 (DMFI)',
    summary: '揭露傳統死抱長天期公債（1900~2022 實質年化僅 1.7%、最大實質回撤高達 -68%，且 1875 年以來股債月報酬正相關多於負相關）的長期拖累陷阱；提出「雙動能固定收益模型（DMFI）」，在中短天期債券板塊間依「相對強弱（Relative Strength）」輪動，並以「絕對動能（Absolute Momentum vs. 國庫券 T-Bills）」作為趨勢防禦濾網。1970/01~2023/06 實證：DMFI 年化報酬 9.4%（逼近 S&P 500 的 10.6%），但年化波動僅 5.6%（S&P 500 為 15.4%）、夏普值高達 0.84（S&P 500 為 0.44）、潰瘍指數僅 1.61（S&P 500 為 12.86）、最大回撤僅 -6.3%（S&P 500 為 -51.0%），正報酬月份高達 76%。'
  },
  {
    title: 'Inside the High-Yield Spread (Verdad Capital Research)',
    author: 'Greg Obenshain / Verdad Research',
    url: 'https://verdadcap.com/archive/inside-the-high-yield-spread',
    tag: '信用利差拆解',
    summary: '將公司債報酬精確拆解為「公債利率因子（Rate Component）」與「信用利差因子（Credit Component：ΔOAS 價格衝擊 + 違約損失）」。實證指出 2022 年債災中，投資等級債（IG）與 BB/B 級債券的虧損幾乎全數來自「無風險公債殖利率飆升」，僅 CCC 級垃圾債因高違約損失與利差大幅擴大而產生嚴重信用虧損。同時建立 1996 年以來各信評（AAA~CCC）在 5 年期存續點之歷史中位數與 NBER 衰退期利差曲線，證明 BB 級位於風險調整後報酬最優甜區，而 CCC 級表面高息實則為典型 Yield Trap。'
  },
  {
    title: 'Managing Risk When Credit Spreads Rise (Verdad Capital Research)',
    author: 'Graham Infinger / Verdad Research',
    url: 'https://verdadcap.com/archive/managing-risk-when-credit-spreads-rise',
    tag: '430bp 尾端風控',
    summary: '驗證高收益債利差（HY OAS Spread）為衡量金融環境鬆緊與非線性尾端風險（Nonlinear Downside Risk）的最佳指標。1954~2020 年歷史數據證明：S&P 500 每一次超過 -30% 的崩盤（Max Drawdown），100% 都發生在「高收益債利差向上突破 10 年中位數（約 4.30% / 430 bps）」後的 6 個月內（見附圖 2610868.jpg）。1954 年以來利差突破 430bp 共 23 次（10 次回落、13 次續飆）；當利差續飆時，股市後 20% 分位數 3 個月即跌 -12%、原油跌 -25.1%，此時切換至國庫券／美國公債與黃金具備最佳風險報酬比。'
  }
];

// Verdad 5Y 存續期間各信用評級利差曲線與歷史違約參數（綜合 Verdad Bond Database & Moody's/S&P 長期統計）
const RATING_CURVE = {
  AAA_AA: { name: 'AAA / AA 頂級公債/企業債', medianSpread: 55, recSpread: 130, crisisSpread: 220, defaultRate: 0.02, recovery: 0.60, dur: 5.5, callable: false, color: '#38bdf8' },
  A:      { name: 'A 級優質投資等級債',       medianSpread: 85, recSpread: 210, crisisSpread: 350, defaultRate: 0.08, recovery: 0.50, dur: 6.2, callable: false, color: '#60a5fa' },
  BBB:    { name: 'BBB 級投資等級債 (LQD)',   medianSpread: 145, recSpread: 320, crisisSpread: 520, defaultRate: 0.25, recovery: 0.45, dur: 6.8, callable: false, color: '#34d399' },
  BB:     { name: 'BB 級高收益品質層 (HY主力)', medianSpread: 275, recSpread: 580, crisisSpread: 850, defaultRate: 0.90, recovery: 0.42, dur: 4.5, callable: true,  color: '#fbbf24' },
  B:      { name: 'B 級高收益中位層 (HY中位)',  medianSpread: 430, recSpread: 850, crisisSpread: 1250, defaultRate: 3.20, recovery: 0.38, dur: 4.0, callable: true,  color: '#fb923c' },
  CCC:    { name: 'CCC 級高風險尾端債 (垃圾債)', medianSpread: 820, recSpread: 1480, crisisSpread: 2100, defaultRate: 11.50, recovery: 0.28, dur: 3.3, callable: true,  color: '#f87171' }
};

// Optimal Momentum (Gary Antonacci) 1970/01 ~ 2023/06 實證績效對照表
const ANTONACCI_STATS = [
  { metric: '年化複合報酬率 (CAGR)', dmfi: '9.4%', sp500: '10.6%', longBond: '6.8% (實質 1.7%)', note: 'DMFI 僅少股市 1.2%，卻避開所有深度崩盤' },
  { metric: '年化標準差 (Volatility)', dmfi: '5.6%', sp500: '15.4%', longBond: '13.2%', note: 'DMFI 波動度僅約股市與長債的 1/3' },
  { metric: '夏普比率 (Sharpe Ratio)', dmfi: '0.84', sp500: '0.44', longBond: '0.28', note: 'DMFI 風險調整後報酬為 S&P 500 的 1.9 倍' },
  { metric: '潰瘍指數 (Ulcer Index)', dmfi: '1.61', sp500: '12.86', longBond: '9.45', note: '衡量回撤深度×持續時間，DMFI 痛苦指數極低' },
  { metric: '歷史最大回撤 (Worst Drawdown)', dmfi: '-6.3%', sp500: '-51.0%', longBond: '-46.0% (實質 -68%)', note: '絕對動能濾網於升息與違約潮自動轉入國庫券' },
  { metric: '平均回撤 (Avg Drawdown)', dmfi: '-0.9%', sp500: '-7.6%', longBond: '-5.8%', note: '資金曲線平滑向上，極適合做核心底倉' },
  { metric: '正報酬月份比例 (% Up Months)', dmfi: '76.0%', sp500: '63.0%', longBond: '56.0%', note: '超過 3/4 月份為正收益，克服投資人行為偏誤' }
];

// Verdad 1954~2020 當高收益債利差突破 430bp (10年中位數) 後之 23 次歷史事件統計
const VERDAD_430_EVENTS = [
  { asset: 'S&P 500 美股指數', retreatAvg: '+5.8%', widenAvg: '-3.9%', widenBottom20: '-12.0%', maxDD: '-30% ~ -55%', action: '利差突破 430bp 應立即減碼股票與高風險信用債' },
  { asset: '高收益公司債 (HY)', retreatAvg: '+4.2%', widenAvg: '-2.8%', widenBottom20: '-8.5%', maxDD: '-22% ~ -35%', action: '利差突破 430bp 時切換至國庫券/公債，待 >600bp 右側回落再買回' },
  { asset: '美國公債 (Treasuries)', retreatAvg: '+1.6%', widenAvg: '+3.4%', widenBottom20: '+0.4%', maxDD: '避險正收益為主', action: '利差擴大伴隨衰退避險時，公債受惠降息與避險買盤' },
  { asset: '黃金 (Gold) / 國庫券', retreatAvg: '+1.9%', widenAvg: '+4.8%', widenBottom20: '+1.1%', maxDD: '極低回撤', action: 'Verdad 實證於利差跨越 10 年中位數時最具吸引力的避風港' },
  { asset: '原油 (WTI Crude Oil)', retreatAvg: '+3.1%', widenAvg: '-8.4%', widenBottom20: '-25.1%', maxDD: '-40%+', action: '信用緊縮傳導至實體經濟時，原物料與新興市場受創最深' }
];

// 來源證明 Dashboard 條目
const SOURCES = [
  ['Optimal Momentum：長債買進持有的迷思', '1900~2022 美國長天期公債實質年化報酬僅 <b>1.7%</b>（美股為 <b>6.4%</b>），但長債歷史最大實質回撤卻高達 <b>-68%</b>（幾乎與美股 -73% 相當）；且任意 10 年持有期下，長債最差表現甚至劣於美股最差表現。',
    [['Optimal Momentum: How Bonds Can Outperform Stocks Long Term', 'https://www.optimalmomentum.com/how-bonds-can-outperform-stocks/']], 'academic'],
  ['Optimal Momentum：股債相關性並非恆負', '自 1875 年以來，美國股市與中期債券的月報酬相關係數為<b>正相關的時間多於負相關</b>（如 2022 年股債同步重挫）；危機初期的流動性拋售往往使所有風險資產相關性趨近於 1。',
    [['Molenaar et al. (2023), Empirical Evidence on the Stock Bond Correlation', 'https://www.optimalmomentum.com/how-bonds-can-outperform-stocks/']], 'academic'],
  ['雙動能固定收益模型 (DMFI) 運作法則', '先依 Verdad 430bp 門檻決定信用債准入資格，再於合規債種間取<b>相對強弱動能（Relative Momentum）</b>贏家，最後以<b>絕對動能（vs. 3M T-Bills）</b>決定持有債券或切換國庫券避險。1970~2023 實證年化 <b>9.4%</b>、夏普 <b>0.84</b>、最大回撤 <b>-6.3%</b>。',
    [['Gary Antonacci: Dual Momentum Fixed Income (DMFI)', 'https://www.optimalmomentum.com/how-bonds-can-outperform-stocks/']], 'model'],
  ['Verdad：高收益利差 10 年中位數 (430bp) 鐵律', '高收益債利差（HY OAS）長期中位數約 <b>4.2%~4.3%（420~430 bps）</b>。1954~2020 年間，<b>所有超過 -30% 的股市崩盤（Max Drawdown）100% 發生在 HY 利差向上突破 430 bps 後的 6 個月內</b>（對應內建實證圖 <code>2610868.jpg</code> 紫色虛線框）。',
    [['Verdad: Managing Risk When Credit Spreads Rise', 'https://verdadcap.com/archive/managing-risk-when-credit-spreads-rise'], ['FRED BAMLH0A0HYM2 (ICE BofA US High Yield OAS)', 'https://fred.stlouisfed.org/series/BAMLH0A0HYM2']], 'official'],
  ['Verdad：2022 公司債報酬之利率 vs. 利差拆解', '公司債總報酬 = <b>配息率 + 公債利率價格變動 + 信用利差增量衝擊 − 預期違約損失 + 台幣匯率效應</b>。2022 年 IG、BB、B 級債券的重挫幾乎全數來自「公債利率上升（Rate Component）」，僅 CCC 級出現嚴重利差擴大與違約雙殺。',
    [['Verdad: Inside the High-Yield Spread (Greg Obenshain)', 'https://verdadcap.com/archive/inside-the-high-yield-spread'], ['FRED BAMLC0A0CM (US Corporate Index OAS)', 'https://fred.stlouisfed.org/series/BAMLC0A0CM']], 'official'],
  ['高收益債違約本金耗損（Yield Trap 校正）', '現金流與長期複利模擬同步扣除 <b>預期違約本金損失 <code>DefaultRate × Multiplier × (1 - Recovery)</code></b>，避免 CCC 級（歷史違約率 11.5%、回收率 28% → 年耗損 -8.28%）誤將票面高息當成永續淨配息。',
    [['Moody\'s Annual Default Study / Verdad Bond Database', 'https://verdadcap.com/archive/inside-the-high-yield-spread']], 'practice'],
  ['起始殖利率修正折現與可贖回債負凸性', '價格變動採起始殖利率調整之精確折現公式 <code>(1 + Δy / (1 + y₀))^(-D) − 1</code>，並採精確差額法拆解 <code>Spread = Total(Δy+ΔOAS) − Rate(Δy)</code>（零交互項重複計算）；BB/B/CCC 高收益債額外納入<b>可贖回價格封頂（Negative Convexity）</b>，避免高估降息漲幅。',
    [['CFA Institute: Fixed-Income Portfolio Management (Duration & Convexity)', 'https://www.cfainstitute.org/']], 'model'],
  ['未避險美元債匯率與券商質押維持率規則', '台灣投資人持有台幣計價美債 ETF 屬未避險美元曝險，USD/TWD 變動同步作用於市值、配息與質押維持率；台灣券商不限用途款項借貸整戶維持率 <b>&lt;130% 追繳</b>、須於 2 個營業日內補至 <b>166.7%</b>，支援切換是否將加碼部位併入整戶擔保品。',
    [['臺灣證券交易所 法規分享站（不限用途款項借貸操作辦法）', 'https://twse-regulation.twse.com.tw/'], ['FRED DEXTAUS (USD/TWD Exchange Rate)', 'https://fred.stlouisfed.org/series/DEXTAUS']], 'official']
];
