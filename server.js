
const express = require("express");
const { createClient } = require("@supabase/supabase-js");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: "1mb" }));

// ==================================
// Supabase 연결
// ==================================

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY;
const CRON_SECRET = process.env.CRON_SECRET;

if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
  console.error("Supabase environment variables are missing.");
  process.exit(1);
}

const supabase = createClient(
  SUPABASE_URL,
  SUPABASE_SECRET_KEY,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  }
);

// ==================================
// 기본 설정
// ==================================

const DEFAULT_STOCKS = [
  {
    id: "STK_1",
    name: "랜덤테크",
    symbol: "RDT",
    price: 50,
    previous_price: 50
  },
  {
    id: "STK_2",
    name: "글로벌바이오",
    symbol: "GBI",
    price: 14.5,
    previous_price: 14.5
  },
  {
    id: "STK_3",
    name: "나노로보틱스",
    symbol: "NRO",
    price: 1.2,
    previous_price: 1.2
  }
];

const AI_LIST = [
  { id: "AI_1", name: "AI Trader 1", threshold: 0.005 },
  { id: "AI_2", name: "AI Trader 2", threshold: 0.010 },
  { id: "AI_3", name: "AI Trader 3", threshold: 0.015 }
];

let aiCycleRunning = false;

// ==================================
// 데이터베이스 초기화
// ==================================

async function initializeDatabase() {
  const { data, error } = await supabase
    .from("stocks")
    .select("id")
    .limit(1);

  if (error) {
    throw new Error("Stocks table connection failed: " + error.message);
  }

  if (!data || data.length === 0) {
    const { error: insertError } = await supabase
      .from("stocks")
      .insert(DEFAULT_STOCKS);

    if (insertError) {
      throw new Error("Stock initialization failed: " + insertError.message);
    }

    console.log("Default stocks created.");
  }

  const { error: aiError } = await supabase
    .from("ai_accounts")
    .upsert(
      AI_LIST.map(ai => ({
        id: ai.id,
        name: ai.name,
        cash: 200000,
        currency: "USD",
        is_active: true
      })),
      { onConflict: "id", ignoreDuplicates: true }
    );

  if (aiError) {
    throw new Error("AI account initialization failed: " + aiError.message);
  }

  console.log("Supabase database connected.");
  console.log("AI accounts initialized.");
}

// ==================================
// 사용자 인증
// ==================================

async function authenticate(req, res, next) {
  try {
    const header = req.headers.authorization || "";

    if (!header.startsWith("Bearer ")) {
      return res.status(401).json({
        error: "Authentication required"
      });
    }

    const token = header.slice(7);

    const { data, error } = await supabase.auth.getUser(token);

    if (error || !data.user) {
      return res.status(401).json({
        error: "Invalid authentication"
      });
    }

    req.user = data.user;
    next();

  } catch (error) {
    console.error("Authentication error:", error.message);

    return res.status(500).json({
      error: "Authentication failed"
    });
  }
}

// ==================================
// AI 매매 실행
// ==================================

async function executeAITrade(ai, stock, side, quantity) {
  const { data, error } = await supabase.rpc("ai_execute_trade", {
    p_ai_id: ai.id,
    p_stock_id: stock.id,
    p_side: side,
    p_quantity: quantity,
    p_price: stock.price
  });

  if (error) {
    throw new Error(
      `${ai.id} ${stock.id} ${side}: ${error.message}`
    );
  }

  console.log("AI TRADE:", data);
  return data;
}

// ==================================
// AI 분석 및 매매
// ==================================

async function runAITradingCycle() {
  if (aiCycleRunning) {
    console.log("AI cycle already running. Skipped.");
    return { success: false, skipped: true };
  }

  aiCycleRunning = true;

  const runKey = "ai-" + Date.now();

  try {
    const { data: run, error: runError } = await supabase
      .from("ai_runs")
      .insert({
        run_key: runKey,
        status: "running",
        details: { source: "render" }
      })
      .select("id")
      .single();

    if (runError) throw runError;

    const { data: stocks, error: stockError } = await supabase
      .from("stocks")
      .select("id, name, symbol, price, previous_price")
      .order("id");

    if (stockError) throw stockError;

    const { data: accounts, error: accountError } = await supabase
      .from("ai_accounts")
      .select("id, name, cash, is_active")
      .eq("is_active", true);

    if (accountError) throw accountError;

    let tradeCount = 0;
    let analysisCount = 0;

    for (const aiConfig of AI_LIST) {
      const ai = accounts.find(a => a.id === aiConfig.id);

      if (!ai) continue;

      for (const stock of stocks) {
        const price = Number(stock.price);
        const previousPrice = Number(stock.previous_price);

        if (
          !Number.isFinite(price) ||
          !Number.isFinite(previousPrice) ||
          price <= 0 ||
          previousPrice <= 0
        ) {
          continue;
        }

        analysisCount++;

        const change = (price - previousPrice) / previousPrice;
        const threshold = aiConfig.threshold;

        const { data: position, error: positionError } = await supabase
          .from("ai_positions")
          .select("quantity")
          .eq("ai_id", ai.id)
          .eq("stock_id", stock.id)
          .maybeSingle();

        if (positionError) throw positionError;

        const held = Number(position?.quantity || 0);
        const cash = Number(ai.cash);

        // 상승 추세: 현재 현금의 최대 5%로 매수
        if (change >= threshold && cash >= price) {
          const budget = Math.min(cash * 0.05, 10000);
          const quantity = Math.floor(budget / price);

          if (quantity > 0) {
            await executeAITrade(ai, stock, "buy", quantity);
            ai.cash -= quantity * price;
            tradeCount++;
          }
        }

        // 하락 추세: 보유 주식의 최대 25% 매도
        else if (change <= -threshold && held >= 1) {
          const quantity = Math.max(1, Math.floor(held * 0.25));
          const safeQuantity = Math.min(quantity, held);

          await executeAITrade(ai, stock, "sell", safeQuantity);
          tradeCount++;
        }
      }
    }

    await supabase
      .from("ai_runs")
      .update({
        status: "completed",
        finished_at: new Date().toISOString(),
        details: {
          source: "render",
          analysisCount,
          tradeCount
        }
      })
      .eq("id", run.id);

    console.log(
      `AI cycle completed. Analyses: ${analysisCount}, Trades: ${tradeCount}`
    );
    return { success: true, analysisCount, tradeCount };

  } catch (error) {
    console.error("AI cycle error:", error.message);

    try {
      await supabase
        .from("ai_runs")
        .update({
          status: "failed",
          finished_at: new Date().toISOString(),
          details: { error: error.message }
        })
        .eq("run_key", runKey);
    } catch (updateError) {
      console.error("AI run update failed:", updateError.message);
    }
    return { success: false, error: "AI cycle failed" };

  } finally {
    aiCycleRunning = false;
  }
}

// ==================================
// 예약된 AI 실행 (Render Cron Job)
// ==================================

app.post("/api/ai/run", async (req, res) => {
  if (!CRON_SECRET) {
    return res.status(503).json({ error: "Cron endpoint is not configured" });
  }

  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const expected = CRON_SECRET;

  const tokenBuffer = Buffer.from(token);
  const expectedBuffer = Buffer.from(expected);

  if (
    tokenBuffer.length !== expectedBuffer.length ||
    !require("crypto").timingSafeEqual(tokenBuffer, expectedBuffer)
  ) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const result = await runAITradingCycle();

    if (!result || !result.success) {
      return res.status(result && result.skipped ? 409 : 500).json(
        result || { success: false, error: "AI cycle did not complete" }
      );
    }

    return res.json(result);
  } catch (error) {
    console.error("Cron AI endpoint error:", error.message);
    return res.status(500).json({ error: "AI cycle failed" });
  }
});

// ==================================
// 서버 상태 확인
// ==================================

app.get("/health", async (req, res) => {
  const { error } = await supabase
    .from("stocks")
    .select("id")
    .limit(1);

  if (error) {
    return res.status(503).json({
      status: "database_error"
    });
  }

  res.json({
    status: "online",
    server: "SISC Exchange",
    database: "connected",
    aiEnabled: true,
    timestamp: Date.now()
  });
});

// ==================================
// 종목 목록
// ==================================

app.get("/api/stocks", async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("stocks")
      .select("id, name, symbol, price, previous_price, updated_at")
      .order("id");

    if (error) throw error;

    res.json({
      success: true,
      stocks: data
    });

  } catch (error) {
    console.error("Stock query error:", error.message);

    res.status(500).json({
      error: "Could not load stocks"
    });
  }
});

// ==================================
// AI 자산 및 거래 조회
// ==================================

app.get("/api/ai/status", async (req, res) => {
  try {
    const [accounts, positions, trades, runs] = await Promise.all([
      supabase
        .from("ai_accounts")
        .select("id, name, cash, currency, is_active")
        .order("id"),

      supabase
        .from("ai_positions")
        .select("ai_id, stock_id, quantity, average_price")
        .order("ai_id"),

      supabase
        .from("ai_trades")
        .select("ai_id, stock_id, side, quantity, price, total_amount, created_at")
        .order("created_at", { ascending: false })
        .limit(30),

      supabase
        .from("ai_runs")
        .select("run_key, status, started_at, finished_at, details")
        .order("started_at", { ascending: false })
        .limit(10)
    ]);

    if (accounts.error) throw accounts.error;
    if (positions.error) throw positions.error;
    if (trades.error) throw trades.error;
    if (runs.error) throw runs.error;

    res.json({
      success: true,
      accounts: accounts.data,
      positions: positions.data,
      recentTrades: trades.data,
      recentRuns: runs.data
    });

  } catch (error) {
    console.error("AI status error:", error.message);
    res.status(500).json({ error: "Could not load AI status" });
  }
});

// ==================================
// 회원 계정 조회 및 생성
// ==================================

app.get("/api/me", authenticate, async (req, res) => {
  try {
    const userId = req.user.id;

    let { data: account, error } = await supabase
      .from("accounts")
      .select("user_id, cash, created_at, updated_at")
      .eq("user_id", userId)
      .maybeSingle();

    if (error) throw error;

    if (!account) {
      const { data: created, error: createError } = await supabase
        .from("accounts")
        .insert({
          user_id: userId,
          cash: 300000
        })
        .select("user_id, cash, created_at, updated_at")
        .single();

      if (createError) {
        if (createError.code === "23505") {
          const result = await supabase
            .from("accounts")
            .select("user_id, cash, created_at, updated_at")
            .eq("user_id", userId)
            .single();

          if (result.error) throw result.error;
          account = result.data;
        } else {
          throw createError;
        }
      } else {
        account = created;
      }
    }

    res.json({
      success: true,
      user: {
        id: req.user.id,
        email: req.user.email
      },
      account
    });

  } catch (error) {
    console.error("Account query error:", error.message);

    res.status(500).json({
      error: "Could not load account"
    });
  }
});

// ==================================
// 오류 처리
// ==================================

app.use((err, req, res, next) => {
  console.error("Server error:", err.message);

  res.status(500).json({
    error: "Internal server error"
  });
});

// ==================================
// 서버 시작
// ==================================

async function startServer() {
  try {
    await initializeDatabase();

    app.listen(PORT, "0.0.0.0", () => {
      console.log("================================");
      console.log("SISC Exchange Server Started");
      console.log("Database: Supabase");
      console.log("AI Trading: Enabled");
      console.log("AI Interval: 30 minutes");
      console.log("================================");

      console.log("AI Trading: Waiting for scheduled Cron Job requests");
    });

  } catch (error) {
    console.error("Startup failed:", error.message);
    process.exit(1);
  }
}

startServer();
