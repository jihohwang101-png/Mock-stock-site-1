const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'exchange_data.json');

app.use(express.json({ limit: '5mb' }));
app.use(express.static(__dirname));

const DEFAULT_AI_CAPITAL = 200000;
const TEN_DAYS_MS = 10 * 24 * 60 * 60 * 1000;
const TEN_DAYS_SEC = 10 * 24 * 60 * 60;
const THIRTY_MIN_MS = 30 * 60 * 1000;

const TF_CONFIG = {
  '1m': { label: '1분봉', count: 30, sec: 60 },
  '6m': { label: '6분봉', count: 30, sec: 360 },
  '30m': { label: '30분봉', count: 24, sec: 1800 },
  '1d': { label: '1일봉', count: 10, sec: 86400 }
};

function roundMoney(v) {
  return Math.round(v * 100) / 100;
}

function getTickSize(p) {
  return Math.max(0.01, roundMoney(p * 0.001));
}

function getKSTTimeInfo() {
  const now = new Date();
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
  const kst = new Date(utcMs + 9 * 3600000);
  return {
    hour: kst.getHours(),
    minute: kst.getMinutes(),
    str: String(kst.getHours()).padStart(2, '0') + ':' + String(kst.getMinutes()).padStart(2, '0')
  };
}

function makeDefaultLogo(text, bg) {
  const svg = '<svg xmlns="http://w3.org" width="80" height="80"><rect width="80" height="80" fill="' + bg + '"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#fff" font-size="28" font-weight="bold" font-family="sans-serif">' + text + '</text></svg>';
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

function createCandles(basePrice, count, stepSec) {
  const now = Math.floor(Date.now() / 1000);
  const candles = new Array();
  let p = basePrice;
  for (let i = count; i >= 1; i--) {
    const open = p;
    const change = (Math.random() - 0.49) * basePrice * 0.025;
    const close = Math.max(0.01, roundMoney(open + change));
    const high = roundMoney(Math.max(open, close) + Math.random() * basePrice * 0.008);
    const low = Math.max(0.01, roundMoney(Math.min(open, close) - Math.random() * basePrice * 0.008));
    const vol = Math.floor(Math.random() * 4000) + 500;
    candles.push({ time: now - i * stepSec, open: open, high: high, low: low, close: close, volume: vol });
    p = close;
  }
  return candles;
}

function initStockCandles(basePrice) {
  return {
    '1m': createCandles(basePrice, 30, 60),
    '6m': createCandles(basePrice, 30, 360),
    '30m': createCandles(basePrice, 24, 1800),
    '1d': createCandles(basePrice, 10, 86400)
  };
}

function createAIAgents(capital) {
  const agents = new Array();
  for (let i = 1; i <= 100; i++) {
    agents.push({
      id: i,
      name: 'AI-' + i,
      enabled: true,
      cash: capital,
      holdings: {},
      style: i % 3 === 0 ? 'TREND' : (i % 3 === 1 ? 'VALUE' : 'SCALP')
    });
  }
  return agents;
}

function createInitialDB() {
  const s1 = initStockCandles(50.0);
  const s2 = initStockCandles(14.5);
  const s3 = initStockCandles(1.2);
  return {
    stocks: new Array(
      { id: 'STK_1', name: '랜덤테크', logo: makeDefaultLogo('RT', '#2563eb'), base: 50.0, price: s1['1m'][s1['1m'].length - 1].close, totalShares: 1000000, candles: s1, aiOrders: new Array() },
      { id: 'STK_2', name: '글로벌바이오', logo: makeDefaultLogo('GB', '#059669'), base: 14.5, price: s2['1m'][s2['1m'].length - 1].close, totalShares: 500000, candles: s2, aiOrders: new Array() },
      { id: 'STK_3', name: '나노로보틱스', logo: makeDefaultLogo('NR', '#d97706'), base: 1.2, price: s3['1m'][s3['1m'].length - 1].close, totalShares: 2000000, candles: s3, aiOrders: new Array() }
    ),
    news: new Array(
      { id: 1, title: '24시간 AI 서버 가동 및 10일 자동정리 안내', content: 'Render 서버에서 AI가 30분마다 시장을 분석하여 실시간 호가 거래를 수행합니다. KST 08~18시는 10대, 18~08시는 2대가 활동하며 10일이 지난 거래와 미체결 주문은 자동 삭제됩니다.', time: '공지' }
    ),
    aiConfig: {
      enabled: true,
      dayStart: 8,
      dayEnd: 18,
      dayCount: 10,
      nightCount: 2,
      defaultCap: DEFAULT_AI_CAPITAL,
      lastAnalysisAt: 0,
      cachedPlan: {}
    },
    aiAgents: createAIAgents(DEFAULT_AI_CAPITAL),
    users: {},
    recentTrades: new Array()
  };
}

let db = null;
try {
  if (fs.existsSync(DATA_FILE)) db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
} catch (e) {
  db = null;
}
if (!db) db = createInitialDB();

function saveDB() {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(db));
  } catch (e) {}
}

function getScheduledAICount() {
  if (!db.aiConfig.enabled) return 0;
  const kst = getKSTTimeInfo();
  const cfg = db.aiConfig;
  const isDay = cfg.dayStart <= cfg.dayEnd ? (kst.hour >= cfg.dayStart && kst.hour < cfg.dayEnd) : (kst.hour >= cfg.dayStart || kst.hour < cfg.dayEnd);
  return isDay ? cfg.dayCount : cfg.nightCount;
}

function seedInitialBook(stock) {
  const tick = getTickSize(stock.price);
  const activeCount = Math.max(1, getScheduledAICount());
  for (let i = 1; i <= 5; i++) {
    stock.aiOrders.push({
      aiId: (i % activeCount) + 1,
      side: 'SELL',
      price: roundMoney(stock.price + i * tick),
      qty: Math.floor(Math.random() * 150) + 40
    });
    const bp = roundMoney(stock.price - i * tick);
    if (bp >= 0.01) {
      stock.aiOrders.push({
        aiId: ((i + 1) % activeCount) + 1,
        side: 'BUY',
        price: bp,
        qty: Math.floor(Math.random() * 150) + 40
      });
    }
  }
}

function updateStockCandles(stock, tradePrice, tradeQty) {
  const now = Math.floor(Date.now() / 1000);
  Object.keys(TF_CONFIG).forEach(function(tf) {
    const cfg = TF_CONFIG[tf];
    if (!stock.candles[tf]) stock.candles[tf] = new Array();
    const list = stock.candles[tf];
    const last = list[list.length - 1];
    if (!last || now - last.time >= cfg.sec) {
      list.push({ time: now, open: tradePrice, high: tradePrice, low: tradePrice, close: tradePrice, volume: tradeQty });
      if (list.length > cfg.count) list.shift();
    } else {
      last.close = tradePrice;
      if (tradePrice > last.high) last.high = tradePrice;
      if (tradePrice < last.low) last.low = tradePrice;
      last.volume += tradeQty;
    }
  });
}

function cleanupExpiredData() {
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  db.recentTrades = db.recentTrades.filter(function(t) { return !t.ts || nowMs - t.ts < TEN_DAYS_MS; });
  db.stocks.forEach(function(stock) {
    Object.keys(TF_CONFIG).forEach(function(tf) {
      if (stock.candles[tf]) {
        stock.candles[tf] = stock.candles[tf].filter(function(c) { return nowSec - c.time < TEN_DAYS_SEC; });
      }
    });
  });
  Object.values(db.users).forEach(function(u) {
    if (!u.openOrders || !u.openOrders.length) return;
    const rem = new Array();
    for (let i = 0; i < u.openOrders.length; i++) {
      const o = u.openOrders[i];
      if (o.createdAt && nowMs - o.createdAt >= TEN_DAYS_MS) {
        if (o.side === 'BUY') u.cash = roundMoney(u.cash + o.price * o.qty);
        else if (u.holdings[o.stockId]) u.holdings[o.stockId].shares += o.qty;
      } else {
        rem.push(o);
      }
    }
    u.openOrders = rem;
  });
}

function runAI30MinAnalysis(force) {
  const now = Date.now();
  if (!force && now - (db.aiConfig.lastAnalysisAt || 0) < THIRTY_MIN_MS && Object.keys(db.aiConfig.cachedPlan || {}).length > 0) return;
  const plan = {};
  db.stocks.forEach(function(stock) {
    const candles = stock.candles['30m'] && stock.candles['30m'].length ? stock.candles['30m'] : stock.candles['1m'];
    const recent = candles.slice(-10);
    const avgPrice = recent.length ? recent.reduce(function(s, c) { return s + c.close; }, 0) / recent.length : stock.price;
    const diffRatio = (stock.price - avgPrice) / (avgPrice || 1);
    let buyBias = 0.5 - diffRatio * 3.0;
    buyBias = Math.min(0.82, Math.max(0.18, buyBias));
    plan[stock.id] = { fairValue: roundMoney(avgPrice), buyBias: buyBias, analyzedAt: now };
  });
  db.aiConfig.cachedPlan = plan;
  db.aiConfig.lastAnalysisAt = now;
}

function executeMarketMatch(stock, takerSide, qty, takerAI) {
  let rem = qty;
  let lastExecPrice = stock.price;
  let totalExecQty = 0;

  if (takerSide === 'BUY') {
    const aiAsks = stock.aiOrders.filter(function(o) { return o.side === 'SELL'; }).sort(function(a, b) { return a.price - b.price; });
    for (let i = 0; i < aiAsks.length; i++) {
      const ord = aiAsks[i];
      if (rem <= 0) break;
      const fill = Math.min(rem, ord.qty);
      if (takerAI) {
        const cost = roundMoney(ord.price * fill);
        if (takerAI.cash < cost) break;
        takerAI.cash = roundMoney(takerAI.cash - cost);
        if (!takerAI.holdings[stock.id]) takerAI.holdings[stock.id] = { shares: 0, avg: 0 };
        const th = takerAI.holdings[stock.id];
        th.avg = roundMoney((th.shares * th.avg + cost) / (th.shares + fill));
        th.shares += fill;
      }
      const makerAI = db.aiAgents[ord.aiId - 1];
      if (makerAI) makerAI.cash = roundMoney(makerAI.cash + ord.price * fill);
      ord.qty -= fill;
      rem -= fill;
      lastExecPrice = ord.price;
      totalExecQty += fill;
    }
    stock.aiOrders = stock.aiOrders.filter(function(o) { return o.qty > 0; });
  } else {
    const aiBids = stock.aiOrders.filter(function(o) { return o.side === 'BUY'; }).sort(function(a, b) { return b.price - a.price; });
    for (let i = 0; i < aiBids.length; i++) {
      const ord = aiBids[i];
      if (rem <= 0) break;
      const fill = Math.min(rem, ord.qty);
      if (takerAI) {
        const th = takerAI.holdings[stock.id];
        if (!th || th.shares < fill) break;
        th.shares -= fill;
        takerAI.cash = roundMoney(takerAI.cash + ord.price * fill);
      }
      const makerAI = db.aiAgents[ord.aiId - 1];
      if (makerAI) {
        if (!makerAI.holdings[stock.id]) makerAI.holdings[stock.id] = { shares: 0, avg: 0 };
        const mh = makerAI.holdings[stock.id];
        mh.avg = roundMoney((mh.shares * mh.avg + ord.price * fill) / (mh.shares + fill));
        mh.shares += fill;
      }
      ord.qty -= fill;
