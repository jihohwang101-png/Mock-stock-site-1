
const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const DB_PATH = path.join(__dirname, 'db.json');

app.use(express.json({ limit: '5mb' }));

// 데이터베이스 파일 외부 공개 방지
app.get('/db.json', (req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use(express.static(__dirname));

// ==============================
// 시간 설정
// ==============================

const DAY_MS = 86400000;
const TEN_DAYS_MS = 10 * DAY_MS;
const THIRTY_MIN_MS = 30 * 60 * 1000;

const TFS = {
  '1m': [60, 60],
  '6m': [60, 360],
  '30m': [48, 1800],
  '1d': [10, 86400]
};

// ==============================
// 기본 함수
// ==============================

const round = (v) => Math.round(v * 100) / 100;

const getTick = (p) =>
  Math.max(0.01, round(p * 0.001));

const getKST = () => {
  const k = new Date(
    Date.now() +
    new Date().getTimezoneOffset() * 60000 +
    9 * 3600000
  );

  return {
    h: k.getHours(),
    str:
      String(k.getHours()).padStart(2, '0') +
      ':' +
      String(k.getMinutes()).padStart(2, '0')
  };
};

// ==============================
// 캔들 생성
// ==============================

function makeCandles(base, cnt, sec) {
  const now = Math.floor(Date.now() / 1000);
  const arr = [];
  let p = base;

  for (let i = cnt; i >= 1; i--) {
    const o = p;

    const c = Math.max(
      0.01,
      round(o + (Math.random() - 0.49) * base * 0.025)
    );

    arr.push({
      time: now - i * sec,
      open: o,
      close: c,
      high: round(
        Math.max(o, c) + Math.random() * base * 0.008
      ),
      low: Math.max(
        0.01,
        round(Math.min(o, c) - Math.random() * base * 0.008)
      ),
      volume: Math.floor(Math.random() * 3000) + 500
    });

    p = c;
  }

  return arr;
}

function initCandles(base) {
  const res = {};

  for (const k in TFS) {
    res[k] = makeCandles(
      base,
      TFS[k][0],
      TFS[k][1]
    );
  }

  return res;
}

// ==============================
// AI 계정 생성
// ==============================

function makeAgents(cap) {
  const list = [];

  for (let i = 1; i <= 100; i++) {
    list.push({
      id: i,
      name: 'AI-' + i,
      enabled: true,
      cash: cap,
      holdings: {},
      style:
        i % 3 === 0
          ? 'TREND'
          : i % 3 === 1
            ? 'VALUE'
            : 'SCALP'
    });
  }

  return list;
}

// ==============================
// 데이터베이스 초기화
// ==============================

function createDefaultDB() {
  return {
    stocks: [
      {
        id: 'STK_1',
        name: '랜덤테크',
        logo: '',
        base: 50,
        price: 50,
        totalShares: 1000000,
        candles: initCandles(50),
        aiOrders: []
      },
      {
        id: 'STK_2',
        name: '글로벌바이오',
        logo: '',
        base: 14.5,
        price: 14.5,
        totalShares: 500000,
        candles: initCandles(14.5),
        aiOrders: []
      },
      {
        id: 'STK_3',
        name: '나노로보틱스',
        logo: '',
        base: 1.2,
        price: 1.2,
        totalShares: 2000000,
        candles: initCandles(1.2),
        aiOrders: []
      }
    ],

    news: [
      {
        id: 1,
        title: '24시간 AI 서버 가동 안내',
        content: '30분마다 시장을 분석하여 실시간 호가 거래를 수행합니다.',
        time: '공지'
      }
    ],

    aiConfig: {
      enabled: true,
      dayStart: 8,
      dayEnd: 18,
      dayCount: 10,
      nightCount: 2,
      defaultCap: 200000,
      lastAnalysisAt: 0,
      cachedPlan: {}
    },

    aiAgents: makeAgents(200000),
    users: {},
    recentTrades: []
  };
}

let db;

try {
  if (fs.existsSync(DB_PATH)) {
    db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));

    db.stocks = db.stocks || [];
    db.news = db.news || [];
    db.users = db.users || {};
    db.recentTrades = db.recentTrades || [];
    db.aiConfig = db.aiConfig || createDefaultDB().aiConfig;
    db.aiAgents = db.aiAgents || makeAgents(200000);

    db.stocks.forEach(st => {
      st.candles = st.candles || initCandles(st.price);
      st.aiOrders = st.aiOrders || [];

      for (const k in TFS) {
        st.candles[k] = st.candles[k] || [];
      }
    });

    console.log('Database loaded successfully.');

  } else {
    db = createDefaultDB();
    fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
    console.log('New database created.');
  }

} catch (err) {
  console.error('Database loading failed:', err);
  process.exit(1);
}

// ==============================
// 데이터 저장
// ==============================

function saveDB() {
  try {
    const tempPath = DB_PATH + '.tmp';

    fs.writeFileSync(
      tempPath,
      JSON.stringify(db)
    );

    fs.renameSync(tempPath, DB_PATH);

  } catch (e) {
    console.error('Database save error:', e);
  }
}

// ==============================
// 활성 AI 수 계산
// ==============================

function getActiveAICount() {
  if (!db.aiConfig.enabled) return 0;

  const { h } = getKST();

  const {
    dayStart,
    dayEnd,
    dayCount,
    nightCount
  } = db.aiConfig;

  const isDay =
    dayStart <= dayEnd
      ? h >= dayStart && h < dayEnd
      : h >= dayStart || h < dayEnd;

  return Math.min(
    100,
    Math.max(0, Math.floor(isDay ? dayCount : nightCount))
  );
}

// ==============================
// AI 호가 생성
// ==============================

function seedBook(st) {
  const tick = getTick(st.price);
  const n = Math.max(1, getActiveAICount());

  for (let i = 1; i <= 5; i++) {
    st.aiOrders.push({
      aiId: (i % n) + 1,
      side: 'SELL',
      price: round(st.price + i * tick),
      qty: Math.floor(Math.random() * 120) + 30
    });

    const bp = round(st.price - i * tick);

    if (bp >= 0.01) {
      st.aiOrders.push({
        aiId: ((i + 1) % n) + 1,
        side: 'BUY',
        price: bp,
        qty: Math.floor(Math.random() * 120) + 30
      });
    }
  }
}

// ==============================
// 캔들 업데이트
// ==============================

function addCandle(st, price, qty) {
  const now = Math.floor(Date.now() / 1000);

  for (const k in TFS) {
    const [cnt, sec] = TFS[k];

    const list =
      st.candles[k] ||
      (st.candles[k] = []);

    const last = list[list.length - 1];

    if (!last || now - last.time >= sec) {
      list.push({
        time: now,
        open: price,
        high: price,
        low: price,
        close: price,
        volume: qty
      });

      if (list.length > cnt) {
        list.shift();
      }

    } else {
      last.close = price;
      last.high = Math.max(last.high, price);
      last.low = Math.min(last.low, price);
      last.volume += qty;
    }
  }
}

// ==============================
// 10일 지난 데이터 삭제
// ==============================

function cleanup10Days() {
  const now = Date.now();
  const nowSec = Math.floor(now / 1000);

  db.recentTrades = db.recentTrades.filter(
    t => !t.ts || now - t.ts < TEN_DAYS_MS
  );

  db.stocks.forEach(st => {
    for (const k in TFS) {
      if (st.candles[k]) {
        st.candles[k] = st.candles[k].filter(
          c => nowSec - c.time < TEN_DAYS_MS / 1000
        );
      }
    }
  });

  Object.values(db.users).forEach(u => {
    u.openOrders = (u.openOrders || []).filter(o => {
      if (
        o.createdAt &&
        now - o.createdAt >= TEN_DAYS_MS
      ) {
        if (o.side === 'BUY') {
          u.cash = round(u.cash + o.price * o.qty);

        } else if (u.holdings[o.stockId]) {
          u.holdings[o.stockId].shares += o.qty;
        }

        return false;
      }

      return true;
    });
  });
}

// ==============================
// 30분 AI 시장 분석
// ==============================

function analyze30Min(force = false) {
  const now = Date.now();

  if (
    !force &&
    now - db.aiConfig.lastAnalysisAt < THIRTY_MIN_MS &&
    Object.keys(db.aiConfig.cachedPlan).length
  ) {
    return;
  }

  const plan = {};

  db.stocks.forEach(st => {
    const cs = (
      st.candles['30m'] &&
      st.candles['30m'].length
        ? st.candles['30m']
        : st.candles['1m']
    ).slice(-10);

    const avg = cs.length
      ? cs.reduce((a, b) => a + b.close, 0) / cs.length
      : st.price;

    const bias = Math.min(
      0.82,
      Math.max(
        0.18,
        0.5 - ((st.price - avg) / (avg || 1)) * 3
      )
    );

    plan[st.id] = {
      fair: round(avg),
      bias
    };
  });

  db.aiConfig.cachedPlan = plan;
  db.aiConfig.lastAnalysisAt = now;

  console.log('AI market analysis completed.');
}

// ==============================
// AI 주문 체결
// ==============================

function execAIMatch(st, side, qty, ai) {
  let rem = qty;
  let lastP = st.price;
  let filled = 0;

  const book = st.aiOrders
    .filter(o =>
      o.side === (side === 'BUY' ? 'SELL' : 'BUY')
    )
    .sort((a, b) =>
      side === 'BUY'
        ? a.price - b.price
        : b.price - a.price
    );

  for (const ord of book) {
    if (rem <= 0) break;

    const f = Math.min(rem, ord.qty);

    const maker = db.aiAgents[ord.aiId - 1];

    if (side === 'BUY') {
      const cost = round(ord.price * f);

      if (ai.cash < cost) break;

      ai.cash = round(ai.cash - cost);

      const h =
        ai.holdings[st.id] ||
        (ai.holdings[st.id] = {
          shares: 0,
          avg: 0
        });

      h.avg = round(
        (h.shares * h.avg + cost) /
        (h.shares + f)
      );

      h.shares += f;

      if (maker) {
        maker.cash = round(maker.cash + cost);
      }

    } else {
      const h = ai.holdings[st.id];

      if (!h || h.shares < f) continue;

      h.shares -= f;

      ai.cash = round(
        ai.cash + ord.price * f
      );

      if (maker) {
        const mh =
          maker.holdings[st.id] ||
          (maker.holdings[st.id] = {
            shares: 0,
            avg: 0
          });

        mh.avg = round(
          (mh.shares * mh.avg + ord.price * f) /
          (mh.shares + f)
        );

        mh.shares += f;
      }
    }

    ord.qty -= f;
    rem -= f;
    lastP = ord.price;
    filled += f;
  }

  st.aiOrders = st.aiOrders.filter(
    o => o.qty > 0
  );

  if (filled > 0) {
    st.price = lastP;

    addCandle(st, lastP, filled);

    db.recentTrades.unshift({
      ts: Date.now(),
      time: getKST().str,
      stockName: st.name,
      side,
      price: lastP,
      qty: filled,
      actor: ai.name
    });

    if (db.recentTrades.length > 30) {
      db.recentTrades.pop();
    }
  }

  if (st.aiOrders.length < 8) {
    seedBook(st);
  }
}

// ==============================
// 사용자 주문 체결
// ==============================

function fillUser(u, st, side, price, qty, pending) {
  if (!Number.isFinite(price) || !Number.isFinite(qty) ||
      price <= 0 || qty <= 0) {
    return false;
  }

  const tot = round(price * qty);

  const h =
    u.holdings[st.id] ||
    (u.holdings[st.id] = {
      shares: 0,
      avgPrice: 0
    });

  if (side === 'BUY') {
    if (!pending) {
      if (u.cash < tot) return false;
      u.cash = round(u.cash - tot);
    }

    h.avgPrice = round(
      (h.shares * h.avgPrice + tot) /
      (h.shares + qty)
    );

    h.shares += qty;

  } else {
    if (!pending) {
      if (h.shares < qty) return false;
      h.shares -= qty;
    }

    u.cash = round(u.cash + tot);

    if (h.shares === 0) {
      h.avgPrice = 0;
    }
  }

  addCandle(st, price, qty);

  db.recentTrades.unshift({
    ts: Date.now(),
    time: getKST().str,
    stockName: st.name,
    side,
    price,
    qty,
    actor: u.userName
  });

  if (db.recentTrades.length > 30) {
    db.recentTrades.pop();
  }

  return true;
}

// ==============================
// AI 자동 거래 엔진
// 1초마다 실행
// ==============================

setInterval(() => {
  try {
    const n = getActiveAICount();

    if (n > 0) {
      analyze30Min(false);

      db.stocks.forEach(st => {
        const tick = getTick(st.price);

        const plan =
          db.aiConfig.cachedPlan[st.id] ||
          {
            fair: st.price,
            bias: 0.5
          };

        // 오래된 AI 주문 정리
        if (st.aiOrders.length > 30) {
          const old = st.aiOrders.shift();
          const own = db.aiAgents[old.aiId - 1];

          if (own) {
            if (old.side === 'BUY') {
              own.cash = round(
                own.cash + old.price * old.qty
              );

            } else {
              const h =
                own.holdings[st.id] ||
                (own.holdings[st.id] = {
                  shares: 0,
                  avg: 0
                });

              h.shares += old.qty;
            }
          }
        }

        const ai =
          db.aiAgents[
            Math.floor(Math.random() * n)
          ];

        if (!ai || !ai.enabled) return;

        const prob = Math.min(
          0.85,
          Math.max(
            0.15,
            plan.bias +
            ((plan.fair - st.price) /
              (plan.fair || 1)) * 2
          )
        );

        const isBuy = Math.random() < prob;
        const isMkt = Math.random() < 0.5;

        if (isBuy) {
          const p = isMkt
            ? round(st.price + tick)
            : Math.max(
                0.01,
                round(
                  st.price -
                  (Math.floor(Math.random() * 5) + 1) *
                  tick
                )
              );

          const q = Math.floor(
            (ai.cash * 0.05) / p
          );

          if (
            q >= 1 &&
            ai.cash >= p * q
          ) {
            if (isMkt) {
              execAIMatch(st, 'BUY', q, ai);

            } else {
              ai.cash = round(
                ai.cash - p * q
              );

              st.aiOrders.push({
                aiId: ai.id,
                side: 'BUY',
                price: p,
                qty: q
              });
            }
          }

        } else {
          const h =
            ai.holdings[st.id] ||
            (ai.holdings[st.id] = {
              shares: 20,
              avg: st.price
            });

          if (h.shares < 1) {
            h.shares = 20;
          }

          const q = Math.max(
            1,
            Math.floor(h.shares * 0.25)
          );

          const p = isMkt
            ? Math.max(
                0.01,
                round(st.price - tick)
              )
            : round(
                st.price +
                (Math.floor(Math.random() * 5) + 1) *
                tick
              );

          if (isMkt) {
            execAIMatch(st, 'SELL', q, ai);

          } else {
            const sellQty = Math.min(q, h.shares);

            h.shares -= sellQty;

            st.aiOrders.push({
              aiId: ai.id,
              side: 'SELL',
              price: p,
              qty: sellQty
            });
          }
        }
      });
    }

    // 사용자 지정가 주문 확인
    Object.values(db.users).forEach(u => {
      u.openOrders = (u.openOrders || []).filter(o => {
        const st = db.stocks.find(
          s => s.id === o.stockId
        );

        if (!st) return false;

        if (
          (o.side === 'BUY' && st.price <= o.price) ||
          (o.side === 'SELL' && st.price >= o.price)
        ) {
          const success = fillUser(
            u,
            st,
            o.side,
            o.price,
            o.qty,
            true
          );

          return !success;
        }

        return true;
      });
    });

  } catch (err) {
    console.error('AI trading engine error:', err);
  }

}, 1000);

// ==============================
// 데이터 정리
// 60초마다 실행
// ==============================

setInterval(() => {
  try {
    cleanup10Days();
    saveDB();
  } catch (err) {
    console.error('Cleanup error:', err);
  }
}, 60000);

// ==============================
// 데이터 자동 저장
// 10초마다 실행
// ==============================

setInterval(saveDB, 10000);

// ==============================
// 서버 상태 확인
// ==============================

app.get('/health', (req, res) => {
  res.json({
    status: 'online',
    server: 'SISC Exchange',
    timestamp: Date.now(),
    aiEnabled: db.aiConfig.enabled,
    activeAICount: getActiveAICount(),
    stocks: db.stocks.length
  });
});

// ==============================
// 서버 시작
// ==============================

app.listen(PORT, '0.0.0.0', () => {
  console.log('================================');
  console.log('SISC Exchange Server Started');
  console.log('Port:', PORT);
  console.log('AI Agents:', db.aiAgents.length);
  console.log('Stocks:', db.stocks.length);
  console.log('AI Analysis: Every 30 minutes');
  console.log('AI Trading: Every 1 second');
  console.log('Data Cleanup: Every 60 seconds');
  console.log('Database Save: Every 10 seconds');
  console.log('================================');
});
