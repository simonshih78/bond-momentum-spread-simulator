# 侍其資本 SHAKYA CAPITAL｜債券動能與信用利差動態輪動模擬器 (AI Bonds v2.0)

互動式固定收益量化配置與風險壓力測試儀表板，整合 **Gary Antonacci (Optimal Momentum)** 與 **Verdad Research** 三篇機構級固定收益實證研究與散佈圖 (`2610868.jpg`)，100% 離線可運行。

---

## 核心理論與參考文獻

1. **Optimal Momentum — Gary Antonacci**
   - **《How Bonds Can Outperform Stocks Long Term》** (`https://www.optimalmomentum.com/how-bonds-can-outperform-stocks/`)
   - 透過 **雙動能固定收益 (Dual Momentum Fixed Income, DMFI)** 結合**相對動能 (Relative Strength)** 與 **絕對動能濾網 (Absolute Momentum vs. T-Bills)**，1970/01–2023/06 實證達到 **9.4% CAGR、年化波動 5.6%、夏普比率 0.84、潰瘍指數 1.61、最大回撤僅 -6.3%**。

2. **Verdad Research — Greg Obenshain**
   - **《Inside the High-Yield Spread》** (`https://verdadcap.com/archive/inside-the-high-yield-spread`)
   - 將公司債報酬拆解為無風險利率因子與信用利差因子，揭露 1996–2023 年 AAA 至 CCC 信評等級的真實違約耗損結構，證明中短天期 **BB 級** 位處風險調整後報酬甜區，而 **CCC 級** 表面高息實為 Yield Trap。

3. **Verdad Research — Graham Infinger**
   - **《Managing Risk When Credit Spreads Rise》** (`https://verdadcap.com/archive/managing-risk-when-credit-spreads-rise`) 與實證散佈圖 `2610868.jpg`
   - 統計 1954–2020 年 23 次高收益債利差 (HY OAS) 突破 10 年中位數 (**430 bps / 4.30%**) 事件，證實歷史上 **100% 超過 -30% 的美股重大崩盤** 皆發生於 HY OAS 突破 430 bps 之後。

---

## v2.0 機構校正重點與核心功能

- **五因子精確報酬拆解（含起始殖利率修正、負凸性與匯率）**：
  - 價格變動採 $(1 + \Delta y / (1 + y_0))^{-D} - 1$ 精確折現，並以差額法拆解 `Spread = Total(Δy+ΔOAS) − Rate(Δy)`（零交互項重複計算）。
  - **BB / B / CCC 高收益債** 納入可贖回價格封頂（Negative Convexity）壓縮，避免高估降息漲幅。
  - 納入 **USD/TWD 匯率變動** 對台灣投資人台幣總報酬與質押維持率之即時影響。
- **DMFI × Verdad 430bp 雙重濾網校正**：
  - 當 `HY OAS >= 430 bps` 時自動封鎖信用債准入；若衰退降息期間公債動能仍強於國庫券，正確輪動至 **中短期美國公債**，唯有股債雙殺（公債亦輸國庫券）才 100% 轉入國庫券。
- **高息陷阱（Yield Trap）現金流校正**：
  - 現金流階梯圖、逐年領現軌跡與 100 萬～5,000 萬速查表全面扣除 **預期違約本金耗損**，避免誤將 CCC 級票面配息當永續淨收益。
- **四策略多週期參數化推演**：
  - 比較 **DMFI 雙動能（含反應滯後與 80bp/年換倉摩擦）**、**Verdad 430bp 風控**、**當前靜態債券部位** 與 **死抱 20Y 長天期公債**。
- **互動式 2D 熱力矩陣、質押整戶擔保品開關、參數記憶與分享連結**。

---

## 啟動方式

- **線上瀏覽（GitHub Pages）**：`https://simonshih78.github.io/bond-momentum-spread-simulator/`
- **本地離線開啟**：直接雙擊 `index.html`，或執行 `python app.py` / `run.bat`（自動尋埠 `http://127.0.0.1:8010`）。
