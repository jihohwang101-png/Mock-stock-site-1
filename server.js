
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

  console.log("Supabase database connected.");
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
      console.log("Port:", PORT);
      console.log("Database: Supabase");
      console.log("================================");
    });

  } catch (error) {
    console.error("Startup failed:", error.message);
    process.exit(1);
  }
}

startServer();
