//! APIFULI 渠道统一管理（https://apifuli.com）。
//!
//! - 账户（邮箱/密码）与同步到的 Key 快照写入独立的 DPAPI 加密文件
//!   （`data/apifuli_accounts.dat`，仅当前 Windows 用户可解密），不落明文；
//!   独立文件避免与正在运行的旧版应用争用共享 Stronghold 快照；
//! - 登录、令牌刷新、账户信息、分组、Key 列表全部由后端请求上游，前端只拿掩码；
//! - Key 的完整明文仅在同步时上游返回明文或「显示 Key」时按需返回，列表接口不下发。

use std::sync::{LazyLock, Mutex};
use std::time::Duration;

use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::State;

use crate::state::AppState;

const BASE_URL: &str = "https://apifuli.com";
const STORE_FILE: &str = "apifuli_accounts.dat";

static APIFULI_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));

#[derive(Debug, Clone)]
struct ApiErr {
    status: u16,
    message: String,
}

impl ApiErr {
    fn new(status: u16, message: impl Into<String>) -> Self {
        Self { status, message: message.into() }
    }
}

impl From<ApiErr> for String {
    fn from(e: ApiErr) -> Self {
        e.message
    }
}

#[derive(Serialize, Deserialize, Clone, Default)]
struct ApifuliStore {
    #[serde(default)]
    accounts: Vec<ApifuliAccount>,
}

fn default_site() -> String {
    BASE_URL.to_string()
}

#[derive(Serialize, Deserialize, Clone, Default)]
struct ApifuliAccount {
    #[serde(default)]
    id: String,
    #[serde(default)]
    email: String,
    #[serde(default)]
    note: String,
    #[serde(default = "default_site")]
    site: String,
    #[serde(default)]
    state: String,
    #[serde(default)]
    error: String,
    /// 账户密码：只存保险库；永不进入前端视图。
    #[serde(default)]
    password: String,
    #[serde(default)]
    access_token: String,
    #[serde(default)]
    refresh_token: String,
    #[serde(default)]
    token_expires_at: i64,
    #[serde(default)]
    last_login_at: i64,
    #[serde(default)]
    last_refresh_at: i64,
    #[serde(default)]
    balance: Option<f64>,
    #[serde(default)]
    groups: Vec<Value>,
    #[serde(default)]
    keys: Vec<ApifuliKey>,
}

#[derive(Serialize, Deserialize, Clone, Default)]
struct ApifuliKey {
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    group_id: Value,
    #[serde(default)]
    status: String,
    #[serde(default)]
    quota: f64,
    #[serde(default)]
    quota_used: f64,
    #[serde(default)]
    expires_at: Value,
    #[serde(default)]
    rate_limit_5h: f64,
    #[serde(default)]
    rate_limit_1d: f64,
    #[serde(default)]
    rate_limit_7d: f64,
    #[serde(default)]
    ip_whitelist: Vec<String>,
    #[serde(default)]
    ip_blacklist: Vec<String>,
    #[serde(default)]
    created_at: Value,
    /// 上游返回的完整 Key 明文（或旧快照继承）；只存保险库，不进入列表视图。
    #[serde(default)]
    value: String,
}

#[derive(Serialize, Clone)]
pub struct ApifuliKeyView {
    pub id: String,
    pub name: String,
    pub group_id: Value,
    pub group_name: String,
    pub status: String,
    pub quota: f64,
    pub quota_used: f64,
    pub expires_at: Value,
    pub rate_limit_5h: f64,
    pub rate_limit_1d: f64,
    pub rate_limit_7d: f64,
    pub masked: String,
    pub has_secret: bool,
    pub created_at: Value,
}

#[derive(Serialize, Clone)]
pub struct ApifuliAccountView {
    pub id: String,
    pub email: String,
    pub note: String,
    pub site: String,
    pub state: String,
    pub error: String,
    pub logged_in: bool,
    pub last_login_at: i64,
    pub last_refresh_at: i64,
    pub balance: Option<f64>,
    pub groups: Vec<Value>,
    pub keys: Vec<ApifuliKeyView>,
    pub key_count: usize,
    pub total_quota: f64,
    pub total_quota_used: f64,
    pub has_password: bool,
}

fn lock_store() -> Result<std::sync::MutexGuard<'static, ()>, String> {
    APIFULI_LOCK
        .lock()
        .map_err(|_| "APIFULI 管理状态异常，请重启应用后重试".to_string())
}

fn store_path(data_dir: &std::path::Path) -> std::path::PathBuf {
    data_dir.join("data").join(STORE_FILE)
}

fn load_store(data_dir: &std::path::Path) -> Result<ApifuliStore, String> {
    let path = store_path(data_dir);
    let blob = match std::fs::read(&path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(ApifuliStore::default()),
        Err(e) => return Err(format!("读取 APIFULI 本地数据失败：{e}")),
    };
    if blob.is_empty() {
        return Ok(ApifuliStore::default());
    }
    let plain = crate::vault::dpapi::unprotect(&blob)
        .map_err(|e| format!("APIFULI 本地数据解密失败：{e}"))?;
    serde_json::from_slice(&plain).map_err(|e| format!("APIFULI 本地数据解析失败：{e}"))
}

fn save_store(data_dir: &std::path::Path, store: &ApifuliStore) -> Result<(), String> {
    let plain = serde_json::to_vec(store).map_err(|e| format!("APIFULI 本地数据序列化失败：{e}"))?;
    let blob = crate::vault::dpapi::protect(&plain)
        .map_err(|e| format!("APIFULI 本地数据加密失败：{e}"))?;
    let path = store_path(data_dir);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建 APIFULI 数据目录失败：{e}"))?;
    }
    // 写临时文件后原子替换，避免进程中断留下半截密文
    let tmp = path.with_extension("dat.tmp");
    std::fs::write(&tmp, &blob)
        .map_err(|e| format!("写入 APIFULI 本地数据失败（{}）：{e}", tmp.display()))?;
    std::fs::rename(&tmp, &path)
        .map_err(|e| format!("保存 APIFULI 本地数据失败（{}）：{e}", path.display()))
}

fn now_ms() -> i64 {
    Utc::now().timestamp_millis()
}

fn mask_key(s: &str) -> String {
    let t: Vec<char> = s.chars().collect();
    if t.is_empty() {
        return String::new();
    }
    if t.len() <= 12 {
        format!("{}***", t.iter().take(4).collect::<String>())
    } else {
        format!(
            "{}…{}",
            t.iter().take(6).collect::<String>(),
            t.iter().skip(t.len() - 4).collect::<String>()
        )
    }
}

fn is_full_secret(v: &str) -> bool {
    !v.trim().is_empty() && !v.contains('*') && !v.contains('…') && !v.contains("...")
}

fn value_string(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        _ => String::new(),
    }
}

fn value_f64(v: Option<&Value>) -> Option<f64> {
    match v? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse::<f64>().ok(),
        _ => None,
    }
}

fn value_u64(v: Option<&Value>) -> Option<u64> {
    match v? {
        Value::Number(n) => n.as_u64().or_else(|| n.as_f64().filter(|f| *f >= 0.0).map(|f| f as u64)),
        Value::String(s) => s.trim().parse::<u64>().ok(),
        _ => None,
    }
}

fn string_list(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .map(|arr| arr.iter().map(value_string).filter(|s| !s.trim().is_empty()).collect())
        .unwrap_or_default()
}

fn group_name(groups: &[Value], group_id: &Value) -> String {
    if group_id.is_null() {
        return "未分组".to_string();
    }
    let target = value_string(group_id);
    for g in groups {
        let id = g.get("id").map(value_string).unwrap_or_default();
        if !id.is_empty() && id == target {
            if let Some(name) = g.get("name").and_then(Value::as_str) {
                if !name.is_empty() {
                    return name.to_string();
                }
            }
        }
    }
    if target.is_empty() {
        "未分组".to_string()
    } else {
        target
    }
}

fn view_key(k: &ApifuliKey, groups: &[Value]) -> ApifuliKeyView {
    ApifuliKeyView {
        id: k.id.clone(),
        name: k.name.clone(),
        group_id: k.group_id.clone(),
        group_name: group_name(groups, &k.group_id),
        status: if k.status.is_empty() { "active".to_string() } else { k.status.clone() },
        quota: k.quota,
        quota_used: k.quota_used,
        expires_at: k.expires_at.clone(),
        rate_limit_5h: k.rate_limit_5h,
        rate_limit_1d: k.rate_limit_1d,
        rate_limit_7d: k.rate_limit_7d,
        masked: mask_key(&k.value),
        has_secret: !k.value.is_empty(),
        created_at: k.created_at.clone(),
    }
}

fn view_account(a: &ApifuliAccount) -> ApifuliAccountView {
    let keys: Vec<ApifuliKeyView> = a.keys.iter().map(|k| view_key(k, &a.groups)).collect();
    ApifuliAccountView {
        id: a.id.clone(),
        email: a.email.clone(),
        note: a.note.clone(),
        site: if a.site.is_empty() { BASE_URL.to_string() } else { a.site.clone() },
        state: if a.state.is_empty() { "pending".to_string() } else { a.state.clone() },
        error: a.error.clone(),
        logged_in: a.state == "logged_in",
        last_login_at: a.last_login_at,
        last_refresh_at: a.last_refresh_at,
        balance: a.balance,
        groups: a.groups.clone(),
        key_count: keys.len(),
        total_quota: keys.iter().map(|k| k.quota).sum(),
        total_quota_used: keys.iter().map(|k| k.quota_used).sum(),
        keys,
        has_password: !a.password.is_empty(),
    }
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout_read(Duration::from_secs(30))
        .timeout_write(Duration::from_secs(15))
        .build()
}

fn upstream_message(payload: &Value) -> String {
    payload
        .get("message")
        .and_then(Value::as_str)
        .or_else(|| payload.pointer("/error/message").and_then(Value::as_str))
        .unwrap_or("APIFULI 请求失败")
        .chars()
        .take(400)
        .collect()
}

/// 调用 APIFULI `/api/v1` 接口，校验 `{code:0,data}` 包装并返回 `data`。
fn api_call(method: &str, path: &str, body: Option<Value>, token: Option<&str>) -> Result<Value, ApiErr> {
    let url = format!("{BASE_URL}/api/v1{path}");
    let ag = agent();
    let mut req = match method {
        "GET" => ag.get(&url),
        "POST" => ag.post(&url),
        "PUT" => ag.put(&url),
        "DELETE" => ag.delete(&url),
        _ => return Err(ApiErr::new(400, "不支持的请求方法")),
    };
    req = req.set("Accept", "application/json");
    if let Some(t) = token {
        if !t.is_empty() {
            req = req.set("Authorization", &format!("Bearer {t}"));
        }
    }
    let body_text = body.map(|b| b.to_string());
    let resp = match body_text.as_deref() {
        Some(s) => req.set("Content-Type", "application/json").send_string(s),
        None => req.call(),
    };
    let (status, text) = match resp {
        Ok(r) => (r.status(), r.into_string().unwrap_or_default()),
        Err(ureq::Error::Status(code, r)) => (code, r.into_string().unwrap_or_default()),
        Err(e) => return Err(ApiErr::new(502, format!("无法连接 APIFULI：{e}"))),
    };
    let payload: Value = serde_json::from_str(&text).map_err(|_| {
        ApiErr::new(if status == 0 { 502 } else { status }, "APIFULI 返回了无法解析的响应")
    })?;
    if !(200..300).contains(&status) {
        return Err(ApiErr::new(status, upstream_message(&payload)));
    }
    if payload.get("code").and_then(Value::as_i64) == Some(0) {
        Ok(payload.get("data").cloned().unwrap_or(Value::Null))
    } else {
        let msg = upstream_message(&payload);
        let code = payload.get("code").and_then(Value::as_i64).unwrap_or(status as i64);
        Err(ApiErr::new(if code == 401 { 401 } else { status }, msg))
    }
}

fn expires_ms(data: &Value) -> i64 {
    let secs = value_f64(data.get("expires_in")).filter(|v| *v > 0.0).unwrap_or(1800.0);
    now_ms() + (secs * 1000.0) as i64
}

fn login_with_password(account: &mut ApifuliAccount) -> Result<(), ApiErr> {
    if account.password.is_empty() {
        return Err(ApiErr::new(400, "缺少账户密码，请重新添加账户"));
    }
    let data = api_call(
        "POST",
        "/auth/login",
        Some(json!({ "email": account.email, "password": account.password })),
        None,
    )?;
    if data.get("requires_2fa").and_then(Value::as_bool) == Some(true) {
        return Err(ApiErr::new(400, "该账户启用了两步验证，请在 APIFULI 网站完成验证后再试"));
    }
    let access = data
        .get("access_token")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiErr::new(502, "登录响应缺少访问令牌"))?
        .to_string();
    account.access_token = access;
    account.refresh_token = data
        .get("refresh_token")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    account.token_expires_at = expires_ms(&data);
    account.last_login_at = now_ms();
    Ok(())
}

fn refresh_tokens(account: &mut ApifuliAccount) -> Result<String, ApiErr> {
    if account.refresh_token.is_empty() {
        return Err(ApiErr::new(401, "登录已失效，请重新登录"));
    }
    let data = api_call(
        "POST",
        "/auth/refresh",
        Some(json!({ "refresh_token": account.refresh_token })),
        None,
    )?;
    let access = data
        .get("access_token")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiErr::new(502, "刷新响应缺少访问令牌"))?
        .to_string();
    if let Some(rt) = data.get("refresh_token").and_then(Value::as_str) {
        if !rt.is_empty() {
            account.refresh_token = rt.to_string();
        }
    }
    account.access_token = access.clone();
    account.token_expires_at = expires_ms(&data);
    Ok(access)
}

fn ensure_token(account: &mut ApifuliAccount, force_refresh: bool) -> Result<String, ApiErr> {
    if !force_refresh
        && !account.access_token.is_empty()
        && account.token_expires_at > now_ms() + 30_000
    {
        return Ok(account.access_token.clone());
    }
    refresh_tokens(account)
}

/// 获取可用令牌；刷新失败时若本地保存了密码则回退到密码登录。
fn token_or_login(account: &mut ApifuliAccount, force_refresh: bool) -> Result<String, ApiErr> {
    match ensure_token(account, force_refresh) {
        Ok(t) => Ok(t),
        Err(err) => {
            if account.password.is_empty() {
                return Err(err);
            }
            login_with_password(account)?;
            Ok(account.access_token.clone())
        }
    }
}

/// 携带令牌调用接口；401 时刷新令牌（或回退密码登录）并重试一次。
fn authorized_call(
    account: &mut ApifuliAccount,
    method: &str,
    path: &str,
    body: Option<Value>,
) -> Result<Value, ApiErr> {
    let mut token = if account.access_token.is_empty() {
        token_or_login(account, true)?
    } else {
        account.access_token.clone()
    };
    for attempt in 0..2 {
        match api_call(method, path, body.clone(), Some(&token)) {
            Ok(v) => return Ok(v),
            Err(e) if e.status == 401 && attempt == 0 => {
                token = token_or_login(account, true)?;
            }
            Err(e) => return Err(e),
        }
    }
    Err(ApiErr::new(401, "登录已失效，请重新登录"))
}

fn fetch_keys(token: &str) -> Result<Vec<Value>, ApiErr> {
    let mut list: Vec<Value> = Vec::new();
    let mut total: Option<u64> = None;
    for page in 1..=500u64 {
        let p = api_call(
            "GET",
            &format!("/keys?page={page}&page_size=100"),
            None,
            Some(token),
        )?;
        if let Some(arr) = p.as_array() {
            list.extend(arr.iter().cloned());
            break;
        }
        let items: Vec<Value> = p
            .get("items")
            .and_then(Value::as_array)
            .or_else(|| p.get("list").and_then(Value::as_array))
            .or_else(|| p.get("data").and_then(Value::as_array))
            .cloned()
            .unwrap_or_default();
        let len = items.len();
        list.extend(items);
        let pages = value_u64(p.get("pages").or_else(|| p.get("total_pages")));
        if let Some(t) = value_u64(p.get("total").or_else(|| p.get("total_count"))) {
            total = Some(t);
        }
        if pages.map(|pg| page >= pg).unwrap_or(false)
            || len < 100
            || total.map(|t| list.len() as u64 >= t).unwrap_or(false)
        {
            break;
        }
        if pages.is_none() && total.is_none() && len == 0 {
            return Err(ApiErr::new(502, "APIFULI Key 分页信息不完整"));
        }
    }
    Ok(list)
}

fn parse_key(raw: &Value, previous: Option<&ApifuliKey>) -> Result<ApifuliKey, ApiErr> {
    let id = raw
        .get("id")
        .map(value_string)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiErr::new(502, "APIFULI 返回的 Key 缺少 ID"))?;
    let raw_value = ["key", "api_key", "token", "secret", "plain_text", "value"]
        .iter()
        .find_map(|field| raw.get(*field).and_then(Value::as_str))
        .unwrap_or("");
    let value = if is_full_secret(raw_value) {
        raw_value.to_string()
    } else {
        previous.map(|p| p.value.clone()).unwrap_or_default()
    };
    let group_id = raw
        .get("group_id")
        .cloned()
        .or_else(|| raw.pointer("/group/id").cloned())
        .unwrap_or(Value::Null);
    let status = raw
        .get("status")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or("active")
        .to_string();
    Ok(ApifuliKey {
        id,
        name: raw.get("name").and_then(Value::as_str).unwrap_or("").to_string(),
        group_id,
        status,
        quota: value_f64(raw.get("quota")).unwrap_or(0.0),
        quota_used: value_f64(raw.get("quota_used")).unwrap_or(0.0),
        expires_at: raw.get("expires_at").cloned().unwrap_or(Value::Null),
        rate_limit_5h: value_f64(raw.get("rate_limit_5h")).unwrap_or(0.0),
        rate_limit_1d: value_f64(raw.get("rate_limit_1d")).unwrap_or(0.0),
        rate_limit_7d: value_f64(raw.get("rate_limit_7d")).unwrap_or(0.0),
        ip_whitelist: string_list(raw.get("ip_whitelist")),
        ip_blacklist: string_list(raw.get("ip_blacklist")),
        created_at: raw.get("created_at").cloned().unwrap_or(Value::Null),
        value,
    })
}

fn fetch_remote(token: &str) -> Result<(Vec<Value>, Value, Vec<Value>), ApiErr> {
    let groups_value = api_call("GET", "/groups/available", None, Some(token))?;
    let groups = groups_value.as_array().cloned().unwrap_or_default();
    // me 与 rates 为增强信息：失败不阻断 Key 同步。
    let me = api_call("GET", "/auth/me", None, Some(token)).unwrap_or(Value::Null);
    let keys = fetch_keys(token)?;
    Ok((groups, me, keys))
}

fn apply_remote(
    account: &mut ApifuliAccount,
    groups: Vec<Value>,
    me: &Value,
    raw_keys: Vec<Value>,
) -> Result<(), ApiErr> {
    let old: std::collections::HashMap<String, ApifuliKey> = account
        .keys
        .iter()
        .map(|k| (k.id.clone(), k.clone()))
        .collect();
    let mut keys = Vec::with_capacity(raw_keys.len());
    for raw in &raw_keys {
        let id = raw
            .get("id")
            .map(value_string)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| ApiErr::new(502, "APIFULI 返回的 Key 缺少 ID"))?;
        keys.push(parse_key(raw, old.get(&id))?);
    }
    let user = me.get("user").unwrap_or(me);
    if let Some(balance) = value_f64(user.get("balance")) {
        account.balance = Some(balance);
    }
    account.groups = groups;
    account.keys = keys;
    account.last_refresh_at = now_ms();
    account.state = "logged_in".to_string();
    account.error.clear();
    Ok(())
}

/// 登录（如需要）→ 拉取分组/账户信息/Key 列表 → 写回内存账户。
fn do_sync(account: &mut ApifuliAccount, force_login: bool) -> Result<(), ApiErr> {
    let need_login = force_login
        || account.last_login_at == 0
        || account.state.is_empty()
        || account.state == "pending";
    if need_login {
        login_with_password(account)?;
    }
    let mut token = token_or_login(account, false)?;
    let mut last_err: Option<ApiErr> = None;
    for attempt in 0..2 {
        match fetch_remote(&token) {
            Ok((groups, me, raw_keys)) => {
                apply_remote(account, groups, &me, raw_keys)?;
                return Ok(());
            }
            Err(e) if e.status == 401 && attempt == 0 => {
                last_err = Some(e);
                token = token_or_login(account, true)?;
            }
            Err(e) => return Err(e),
        }
    }
    Err(last_err.unwrap_or_else(|| ApiErr::new(401, "登录已失效，请重新登录")))
}

// ---------------- Tauri 命令 ----------------

#[tauri::command]
pub fn apifuli_list_accounts(state: State<AppState>) -> Result<Vec<ApifuliAccountView>, String> {
    let _guard = lock_store()?;
    let store = load_store(&state.data_dir)?;
    Ok(store.accounts.iter().map(view_account).collect())
}

#[tauri::command(async)]
pub fn apifuli_add_account(
    state: State<AppState>,
    email: String,
    password: String,
    note: Option<String>,
) -> Result<ApifuliAccountView, String> {
    let _guard = lock_store()?;
    add_account_core(&state.data_dir, email, password, note)
}

/// 添加并首次登录同步一个账户（调用方需持有 APIFULI 进程锁）。
fn add_account_core(
    data_dir: &std::path::Path,
    email: String,
    password: String,
    note: Option<String>,
) -> Result<ApifuliAccountView, String> {
    let email = email.trim().to_lowercase();
    if !email.contains('@') || !email.contains('.') || email.len() < 5 {
        return Err("请输入有效的邮箱地址".into());
    }
    if password.is_empty() {
        return Err("请输入账户密码".into());
    }
    let mut store = load_store(data_dir)?;
    if store.accounts.iter().any(|a| a.email.eq_ignore_ascii_case(&email)) {
        return Err("该账户已在 APIFULI 渠道列表中".into());
    }
    let mut account = ApifuliAccount {
        id: format!("ap_{}", uuid::Uuid::new_v4().simple()),
        email,
        note: note.unwrap_or_default().trim().chars().take(120).collect(),
        site: BASE_URL.to_string(),
        state: "pending".to_string(),
        password,
        ..Default::default()
    };
    // 登录与首次同步成功后才入库，失败不留下孤立账户。
    do_sync(&mut account, true)?;
    let view = view_account(&account);
    store.accounts.push(account);
    save_store(data_dir, &store)?;
    Ok(view)
}

/// 本地 CLI 导入：每行 `邮箱 密码`（空白分隔），复用与界面「添加账户」相同的登录同步流程。
/// 仅输出邮箱、Key 数量或脱敏后的错误信息，不输出密码与 Key 明文。
pub fn cli_import_text(data_dir: &std::path::Path, text: &str) -> String {
    let mut report: Vec<String> = Vec::new();
    for (idx, raw) in text.lines().enumerate() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() < 2 {
            report.push(format!("第 {} 行：格式错误（需要邮箱和密码）", idx + 1));
            continue;
        }
        let email = parts[0].to_string();
        let password = parts[1..].join(" ");
        let result = (|| -> Result<ApifuliAccountView, String> {
            let _guard = lock_store()?;
            // 已存在的账户跳过（便于重复执行导入）
            let exists = load_store(data_dir)?
                .accounts
                .iter()
                .any(|a| a.email.eq_ignore_ascii_case(email.trim()));
            if exists {
                return Err("__SKIP__".to_string());
            }
            add_account_core(data_dir, email.clone(), password, None)
        })();
        match result {
            Ok(v) => report.push(format!("{}：成功，同步到 {} 个 Key", v.email, v.keys.len())),
            Err(e) if e == "__SKIP__" => report.push(format!("{}：已存在，跳过", email)),
            Err(e) => report.push(format!("{}：失败 - {}", email, e)),
        }
    }
    report.join("\n")
}

#[tauri::command(async)]
pub fn apifuli_login_account(
    state: State<AppState>,
    account_id: String,
) -> Result<ApifuliAccountView, String> {
    let _guard = lock_store()?;
    let mut store = load_store(&state.data_dir)?;
    let mut account = store
        .accounts
        .iter()
        .find(|a| a.id == account_id)
        .cloned()
        .ok_or_else(|| "账户不存在".to_string())?;
    match do_sync(&mut account, true) {
        Ok(()) => {
            let view = view_account(&account);
            if let Some(slot) = store.accounts.iter_mut().find(|a| a.id == account_id) {
                *slot = account;
            }
            save_store(&state.data_dir, &store)?;
            Ok(view)
        }
        Err(e) => {
            account.state = "login_failed".to_string();
            account.error = e.message.clone();
            if let Some(slot) = store.accounts.iter_mut().find(|a| a.id == account_id) {
                *slot = account;
            }
            let _ = save_store(&state.data_dir, &store);
            Err(e.message)
        }
    }
}

#[tauri::command(async)]
pub fn apifuli_sync_account(
    state: State<AppState>,
    account_id: String,
) -> Result<ApifuliAccountView, String> {
    let _guard = lock_store()?;
    let mut store = load_store(&state.data_dir)?;
    let mut account = store
        .accounts
        .iter()
        .find(|a| a.id == account_id)
        .cloned()
        .ok_or_else(|| "账户不存在".to_string())?;
    match do_sync(&mut account, false) {
        Ok(()) => {
            let view = view_account(&account);
            if let Some(slot) = store.accounts.iter_mut().find(|a| a.id == account_id) {
                *slot = account;
            }
            save_store(&state.data_dir, &store)?;
            Ok(view)
        }
        Err(e) => {
            account.state = if e.status == 401 && account.password.is_empty() {
                "expired".to_string()
            } else {
                "error".to_string()
            };
            account.error = e.message.clone();
            if let Some(slot) = store.accounts.iter_mut().find(|a| a.id == account_id) {
                *slot = account;
            }
            let _ = save_store(&state.data_dir, &store);
            Err(e.message)
        }
    }
}

#[tauri::command]
pub fn apifuli_remove_account(state: State<AppState>, account_id: String) -> Result<(), String> {
    let _guard = lock_store()?;
    let mut store = load_store(&state.data_dir)?;
    let before = store.accounts.len();
    store.accounts.retain(|a| a.id != account_id);
    if store.accounts.len() == before {
        return Err("账户不存在".into());
    }
    save_store(&state.data_dir, &store)
}

/// 按需显示某账户下某个 Key 的完整明文（仅通过显式动作调用）。
#[tauri::command]
pub fn apifuli_reveal_key(
    state: State<AppState>,
    account_id: String,
    key_id: String,
) -> Result<String, String> {
    let _guard = lock_store()?;
    let store = load_store(&state.data_dir)?;
    let account = store
        .accounts
        .iter()
        .find(|a| a.id == account_id)
        .ok_or_else(|| "账户不存在".to_string())?;
    let key = account
        .keys
        .iter()
        .find(|k| k.id == key_id)
        .ok_or_else(|| "Key 不存在".to_string())?;
    if key.value.is_empty() {
        return Err("本机未缓存完整 Key，请同步账户或重新创建 Key".into());
    }
    Ok(key.value.clone())
}

#[tauri::command(async)]
pub fn apifuli_delete_key(
    state: State<AppState>,
    account_id: String,
    key_id: String,
) -> Result<ApifuliAccountView, String> {
    let _guard = lock_store()?;
    let mut store = load_store(&state.data_dir)?;
    let mut account = store
        .accounts
        .iter()
        .find(|a| a.id == account_id)
        .cloned()
        .ok_or_else(|| "账户不存在".to_string())?;
    let path = format!("/keys/{}", urlencoding::encode(&key_id));
    authorized_call(&mut account, "DELETE", &path, None)?;
    do_sync(&mut account, false)?;
    let view = view_account(&account);
    if let Some(slot) = store.accounts.iter_mut().find(|a| a.id == account_id) {
        *slot = account;
    }
    save_store(&state.data_dir, &store)?;
    Ok(view)
}

#[tauri::command(async)]
pub fn apifuli_set_key_status(
    state: State<AppState>,
    account_id: String,
    key_id: String,
    status: String,
) -> Result<ApifuliAccountView, String> {
    if status != "active" && status != "inactive" {
        return Err("状态只能是启用或停用".into());
    }
    let _guard = lock_store()?;
    let mut store = load_store(&state.data_dir)?;
    let mut account = store
        .accounts
        .iter()
        .find(|a| a.id == account_id)
        .cloned()
        .ok_or_else(|| "账户不存在".to_string())?;
    let path = format!("/keys/{}", urlencoding::encode(&key_id));
    authorized_call(&mut account, "PUT", &path, Some(json!({ "status": status })))?;
    do_sync(&mut account, false)?;
    let view = view_account(&account);
    if let Some(slot) = store.accounts.iter_mut().find(|a| a.id == account_id) {
        *slot = account;
    }
    save_store(&state.data_dir, &store)?;
    Ok(view)
}
