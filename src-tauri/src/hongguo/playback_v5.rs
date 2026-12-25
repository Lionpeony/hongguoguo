//! 红果 App 端 V5 播放签名（逐字节移植自 src/native/playback-v5.js）。
//! 只服务官方 HTTPS 播放入口；随机数与时间可注入，便于与 JS golden vectors 对齐。
#![allow(dead_code)]

use std::collections::VecDeque;
use std::io::Read;
use std::sync::OnceLock;

use base64::{
    engine::general_purpose::{STANDARD as BASE64_STD, URL_SAFE_NO_PAD},
    Engine as _,
};

use super::account_client::now_ms;
use super::app_medusa::{aes_mix, key_hash, xmxor};
use super::app_sign::{get_iv, sum_md5};
use super::sign::{hex_lower, md5_bytes, sm3};

pub const DEFAULT_FIELD21: u16 = 369;

const MAGIC_HEX: &str = "2d4b4fca49750d433fb5ae2c226dcc56";
const SIGN_KEY_HEX: &str = "b23c2a470a20d105dc3f8c4438f8272ed46d6c89ffdcdedd5108698d26e9489d";
const SBOX_HEX: &str = concat!(
    "53290fe9e51f316f90f74a7e034d367784ab49237cd0135cdc632c322fd3be0e2624a417ecd9151a7ff64f60730a87f9445ec6ada2f865d22b696c4188f24c0df37b75510b939f6bc2fe6883e68bc8c722181ba0bdb08c9871b50c9a16b46eea8eed20ba4b8a14e0fcf1468dbbef05a93e5a9d7dcf06898635c1fd99f5de287a",
    "80c594daaab19b6279fbd75070cb52eb2555c456e39e7839853874e2f0013ac0b64742d8ca10e4b79c955de8b843ce4ed464a6a72ed508091c92e7b3eedd1e1dd12afac321618fa3d65f9167c982f43d66a53c6a1997585b346dbf9672ff37cdbc073b2dae11453304df00815476b2a13fccdb30b957a8acafe1274002485912",
    "38922563e36406d37a24100b7902a028044e218453c2a399199c9d13dc40c55ba67e502273850ebdc1a2e2188b8f2d9e3cb909b8c46a2a9f4a6dd93007eafa65b7b3a881aa908cc74f0ad76bbbb58617c37012ca05a469fd44e62eecf1e4272ce860c0ae5eadf99b20d8f0234174006f3f110d7657d01645d4eff8f71471cbfe",
    "1cb2f52648727bf3c9de55153e031b4d61757db63dbf7782eeafe9018a8891362fb14759ac32bab03b349aeb5a377c5156be4c8dfbe13a684bda39cf836697c894545fe0f2491acea9fc6252f4ff1e0fe72bd2df6e67a7f635e5bcc6d1a5dd951d89960887a18eb40c785cdb1f80ed42299333ab98cdd67f316cd54346585dcc",
    "d759fb722789b08807cc0fda293f7e5e1819bb0353517020b31d3d00374952bea2c421e862040a9ec892a05b266b7a0d0cc316f483b81af39715657ffe32ad8de0c13077646035236ee5363e5f900e9a7cf850a81cd9960b6df73317226f99eaa6fff15cec34acb98246639b918ab2851466a7cdfc4ad1b52c2ae95a58d3734e",
    "47ddd5b7560193f644ef9c408b7dee39b4d6aabf4de761e3252d4c7ba3843187745d55e6a5db05d42b45caed43c0c5d0b64bfa9d94a4a9d8f2f0e1a108dcfd288fd2bc1fc7bd675412138169cb09249875ba3b68cfb11180afae104fc9789571c6dfce02413886796ae21e3c488cc21b9f423a066c2eabf98e2fdeeb5776e4f5",
    "d09a515ba58cbbab3e37b09fd4f6d9244df80512e84cd7956be301cf64f1429d58577cc241f3a2c655144f81aaf95a4e108da894b38970561ae9002619fbbac91fa922ed202bfc62cb08e0de2a7f3631435f8b47c8a3c563b4db4071ce74c46da6fa696a9e282d1e825d663b93bfd56c48dce1884bb10fccea063929f746443f",
    "d830a4232e53da21a1f2d1bdfebc3a02c10a1b8ad31d04fd616590d272ac737e98eb33af60528716bee78ec0ee8699031177277d9cff32542c67caf5f44591681335ae0e178f3409a7803db83892dde5b9b7f0c750e24aef077badd678a09b850b84ec1597e4963cb5e675df1c0d6fb618496ecd76c35c798325590c2fb27a5e"
);
const HASH_TABLE: [u32; 64] = [
    0xebb64faf, 0x07aadcc2, 0xcf3187bf, 0xe01138ff, 0x6d0bfcff, 0x5a30a3be, 0xb41ad638, 0x34180eb8, 0xf233eb6f, 0xb1a584cc, 0xccc30dc7, 0x47d1db51, 0xd55653de, 0x70a84fa1, 0x57473c12, 0xf76f0288, 0x2c077f0a, 0xda0dcad0, 0xfbb86f6c, 0xfdc4cf00, 0x688a020d, 0xe676c6a6, 0x8cd6338b, 0x1a3c8d0e, 0xcce8b06b, 0x6ad0ed0b, 0xa0522717, 0xdc71ac83, 0x2285db71, 0xd5b4dda6, 0x736f8650, 0x6560306c, 0x617ce2a6, 0xe423417e, 0x0a40e143, 0x544e4032, 0x88dffb2a, 0x716c1ae0, 0x4c467a88, 0x05b23bb3, 0xe1d0b866, 0xbaa3dcb8, 0xae3374d3, 0xc3381a50, 0x1702f75b, 0xfe6da368, 0xf0b4cf48, 0x4e0ffbb8, 0x72aad10d, 0x26c53a3d, 0xf2bce0f6, 0xb4557581, 0x4a257fdd, 0x8c3182a2, 0xab0b3b86, 0x3d5dfb14, 0x4f103634, 0xd37b52d7, 0x444eff16, 0xeb0a33d1, 0x6ca86f6e, 0x00284ba7, 0x08387cfa, 0x5fb37586
];

fn hex_to_bytes(hex: &str) -> Vec<u8> {
    let bytes = hex.as_bytes();
    (0..bytes.len() / 2)
        .map(|i| u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).expect("静态常量 hex 合法"))
        .collect()
}

fn magic() -> &'static [u8] {
    static VALUE: OnceLock<Vec<u8>> = OnceLock::new();
    VALUE.get_or_init(|| hex_to_bytes(MAGIC_HEX))
}

fn sign_key() -> &'static [u8] {
    static VALUE: OnceLock<Vec<u8>> = OnceLock::new();
    VALUE.get_or_init(|| hex_to_bytes(SIGN_KEY_HEX))
}

fn sbox() -> &'static [u8] {
    static VALUE: OnceLock<Vec<u8>> = OnceLock::new();
    VALUE.get_or_init(|| hex_to_bytes(SBOX_HEX))
}

fn random32() -> u32 {
    use ring::rand::{SecureRandom, SystemRandom};
    let mut buf = [0u8; 4];
    if SystemRandom::new().fill(&mut buf).is_ok() {
        u32::from_le_bytes(buf)
    } else {
        // ring 失败几乎不可能；降级值只要求不归零
        (now_ms() as u32) ^ (std::process::id()).rotate_left(13) ^ 0x9e37_79b9
    }
}

/// 进程级 25 字符设备令牌（18 字节随机 nonce 的 base64url，前缀 'A'）。
pub fn device_token() -> &'static str {
    static TOKEN: OnceLock<String> = OnceLock::new();
    TOKEN.get_or_init(|| {
        use ring::rand::{SecureRandom, SystemRandom};
        let mut bytes = [0u8; 18];
        if SystemRandom::new().fill(&mut bytes).is_err() {
            let seed = now_ms();
            for (i, b) in bytes.iter_mut().enumerate() {
                *b = (seed.wrapping_mul(i as u64 + 1) >> 8) as u8;
            }
        }
        format!("A{}", URL_SAFE_NO_PAD.encode(bytes))
    })
}

/// 进程启动时间（毫秒），对应 JS 模块加载时的 PROCESS_STARTED。
pub fn process_started_ms() -> u64 {
    static STARTED: OnceLock<u64> = OnceLock::new();
    *STARTED.get_or_init(now_ms)
}

/// 与 JS encodeURIComponent + 仅保留 `A-Za-z0-9-_.~*` 字面量逐字节一致。
pub fn encode(value: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut out = String::with_capacity(value.len() * 3);
    for &b in value.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~' | b'*') {
            out.push(b as char);
        } else {
            out.push('%');
            out.push(HEX[(b >> 4) as usize] as char);
            out.push(HEX[(b & 15) as usize] as char);
        }
    }
    out
}

fn has_control(value: &str) -> bool {
    value
        .chars()
        .any(|c| ('\u{0}'..='\u{1f}').contains(&c) || ('\u{7f}'..='\u{9f}').contains(&c))
}

fn valid_decimal_id(value: &str) -> bool {
    let bytes = value.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 30
        && (b'1'..=b'9').contains(&bytes[0])
        && bytes[1..].iter().all(u8::is_ascii_digit)
}

fn validate_base(base: &str) -> Result<(), String> {
    if base.is_empty()
        || base.len() > 8192
        || base.chars().any(|c| c.is_whitespace() || c == '?' || c == '#')
    {
        return Err("V5 base 必须是不含 query/fragment 的 HTTPS URL".to_string());
    }
    // shortcut: 只接受已规范化的小写官方 HTTPS 入口，不做完整 URL 归一化；接入动态 base 时改用 url crate
    let Some(rest) = base.strip_prefix("https://") else {
        return Err("V5 base 必须使用 HTTPS".to_string());
    };
    let authority = rest.split('/').next().unwrap_or("");
    if authority.is_empty()
        || authority.contains('@')
        || authority.contains('[')
        || authority.contains(']')
    {
        return Err("V5 base 不得包含凭证或自定义主机".to_string());
    }
    let host = match authority.rsplit_once(':') {
        Some((h, port)) => {
            if port != "443" {
                return Err("V5 base 不得使用自定义端口".to_string());
            }
            h
        }
        None => authority,
    };
    if host.is_empty() {
        return Err("V5 base 主机无效".to_string());
    }
    Ok(())
}

fn validate_values(values: &[(String, String)]) -> Result<Vec<(String, String)>, String> {
    if values.len() > 128 {
        return Err("V5 查询字段过多".to_string());
    }
    let mut out = Vec::with_capacity(values.len());
    for (key, value) in values {
        let key_len = key.encode_utf16().count();
        let value_len = value.encode_utf16().count();
        if key_len == 0
            || key_len > 128
            || value_len > 8192
            || has_control(key)
            || has_control(value)
        {
            return Err("V5 查询字段必须是不含控制字符的受限字符串".to_string());
        }
        out.push((key.clone(), value.clone()));
    }
    let get = |name: &str| {
        out.iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.as_str())
            .unwrap_or("")
    };
    for name in ["device_id", "iid"] {
        if !valid_decimal_id(get(name)) {
            return Err(format!("V5 {} 必须是正整数串", name));
        }
    }
    for name in ["cdid", "version_name", "channel", "os_version", "device_type"] {
        let value = get(name);
        if value.trim().is_empty() || value.encode_utf16().count() > 128 {
            return Err(format!("V5 {} 为必填字段", name));
        }
    }
    if let Some((_, aid)) = out.iter().find(|(k, _)| k == "aid") {
        if aid != "8662" {
            return Err("V5 aid 必须为 8662".to_string());
        }
    }
    Ok(out)
}

fn validate_gzip(body: &[u8]) -> Result<(), String> {
    let mut decoder = flate2::read::GzDecoder::new(body).take(2 * 1024 * 1024 + 1);
    let mut out = Vec::new();
    decoder
        .read_to_end(&mut out)
        .map_err(|_| "V5 body 必须是合法的受限长度 gzip 数据".to_string())?;
    if out.len() > 2 * 1024 * 1024 {
        return Err("V5 body 解压后超过 2MB".to_string());
    }
    Ok(())
}

/// V5 分支：getIv(getIv(getIv(0x20230928, query), body), le32(ts)) & 15（无 legacy 映射）。
pub fn branch_v5(query_hash: &[u8], body_hash: &[u8], ts: u32) -> u32 {
    let iv = get_iv(
        get_iv(get_iv(0x2023_0928, query_hash), body_hash),
        &ts.to_le_bytes(),
    );
    iv & 15
}

/// 仅 branch == 12 可用的 V5 哈希，返回 20 字节 f13。
pub fn hash_f13(query: &[u8; 32], body: &[u8; 16], ts: u32) -> Result<[u8; 20], String> {
    if branch_v5(query, body, ts) != 12 {
        return Err("Unsupported v5 hash branch".to_string());
    }
    const SEED: u32 = 0x9d4a_97c2;
    let count = SEED.wrapping_add(ts);
    let mut table = [0u32; 64];
    for i in 0..64 {
        table[i] = HASH_TABLE[i].rotate_right(count.wrapping_add(1));
    }
    let shift = count.wrapping_add(2) & 7;
    let pad: [u8; 4] = [0xfa, 0x45, 0x61, 0xd7].map(|v| {
        let widened = (v as u32) | ((v as u32) << 8);
        ((widened >> shift) & 0xff) as u8
    });
    let mut data = Vec::with_capacity(64);
    data.extend_from_slice(query);
    data.extend_from_slice(body);
    data.extend_from_slice(&ts.to_le_bytes());
    data.extend_from_slice(&pad);
    data.extend_from_slice(&[0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0xa0]);
    let mut schedule = [0u32; 128];
    for i in 0..16 {
        schedule[i] = u32::from_be_bytes([
            data[i * 4],
            data[i * 4 + 1],
            data[i * 4 + 2],
            data[i * 4 + 3],
        ]);
    }
    for i in 0..112 {
        let x = schedule[i + 1];
        let y = schedule[i + 14];
        schedule[i + 16] = schedule[i]
            .wrapping_add(schedule[i + 9])
            .wrapping_add(x.rotate_left(14) ^ x.rotate_left(25) ^ (x >> 3))
            .wrapping_add(y.rotate_left(13) ^ y.rotate_left(15) ^ (y >> 10));
    }
    const INITIAL: [u32; 8] = [
        0x7aba_4fc8,
        0x6716_6507,
        0x6403_fa00,
        0x340f_512f,
        984_304_912,
        3_005_047_866,
        2_874_125_293,
        2_152_413_264,
    ];
    let mut initial = [0u32; 8];
    for i in 0..8 {
        initial[i] = INITIAL[i].rotate_right(count);
    }
    let mut state = initial;
    for i in 0..96u32 {
        let base = SEED.wrapping_add(i);
        let n1 = ((state[4] ^ state[0]) & state[1]) ^ state[4];
        let n2 = state[1].rotate_left(26) ^ state[1].rotate_left(21) ^ state[1].rotate_left(7);
        let n4 = schedule[(base & 127) as usize]
            .wrapping_add(n1)
            .wrapping_add(n2)
            .wrapping_add(table[(base & 63) as usize])
            .wrapping_add(state[6]);
        let n5 = state[3].rotate_left(30) ^ state[3].rotate_left(19) ^ state[3].rotate_left(10);
        let n6 = (state[3] & state[5]) | ((state[3] | state[5]) & state[2]);
        let old = state[7];
        for k in (1..8).rev() {
            state[k] = state[k - 1];
        }
        state[0] = old.wrapping_add(n4);
        state[7] = n5.wrapping_add(n6).wrapping_add(n4);
    }
    let mut output = [0u8; 32];
    for i in 0..8 {
        output[i * 4..i * 4 + 4].copy_from_slice(&state[i].wrapping_add(initial[i]).to_be_bytes());
    }
    let mut folded = [0u8; 16];
    for i in 0..16 {
        folded[i] = output[i] ^ output[i + 16];
    }
    let mut out = [0u8; 20];
    out[..16].copy_from_slice(&folded);
    out[16..].copy_from_slice(&(sum_md5(&folded) | 0x20).to_le_bytes());
    Ok(out)
}

const CARRIER_CON: [[usize; 4]; 4] = [[2, 0, 3, 1], [1, 3, 2, 0], [3, 2, 1, 0], [2, 3, 1, 0]];
const CARRIER_ORDER: [[usize; 16]; 4] = [
    [0, 9, 14, 15, 4, 13, 2, 7, 8, 1, 6, 3, 12, 5, 10, 11],
    [0, 9, 14, 11, 4, 13, 2, 3, 8, 1, 6, 15, 12, 5, 10, 7],
    [0, 9, 14, 3, 4, 13, 2, 15, 8, 1, 6, 11, 12, 5, 10, 7],
    [0, 9, 14, 15, 4, 13, 2, 3, 8, 1, 6, 11, 12, 5, 10, 7],
];
const CARRIER_INITIAL: [u32; 4] = [0xbbb5_de72, 0xd463_8d5b, 0x92a5_f73b, 0x89f8_a1c9];

struct CarrierV5 {
    sbox: Vec<u8>,
    con: [usize; 4],
    order: [usize; 16],
    keys: [[u8; 4]; 12],
}

impl CarrierV5 {
    fn new(key: &[u8; 16], ts: u32) -> Self {
        let word = (ts & 3) as usize;
        let all = sbox();
        let sbox = all[word * 256..(word + 1) * 256].to_vec();
        let con = CARRIER_CON[word];
        let order = CARRIER_ORDER[word];
        let initial = CARRIER_INITIAL[word];
        let mut expanded = [0u8; 48];
        let init_le = initial.to_le_bytes();
        for i in 0..16 {
            expanded[i] = init_le[i % 4] ^ key[i];
        }
        let mut rounds: u32 = 8;
        for i in 4..12usize {
            let at = 4 * (i - 1);
            let mut a = expanded[at];
            let mut b = expanded[at + 1];
            let mut c = expanded[at + 2];
            let mut d = expanded[at + 3];
            if (i & 3) == 0 {
                let temp = ((initial >> (rounds & 24)) as u8) ^ sbox[b as usize];
                b = sbox[c as usize];
                c = sbox[d as usize];
                d = sbox[a as usize];
                a = temp;
            }
            rounds += 2;
            expanded[at + 4] = a ^ expanded[at - 12];
            expanded[at + 5] = b ^ expanded[at - 11];
            expanded[at + 6] = c ^ expanded[at - 10];
            expanded[at + 7] = d ^ expanded[at - 9];
        }
        let mut keys = [[0u8; 4]; 12];
        for i in 0..12 {
            keys[i].copy_from_slice(&expanded[i * 4..i * 4 + 4]);
        }
        Self {
            sbox,
            con,
            order,
            keys,
        }
    }

    fn add_key(rows: &mut [[u8; 4]; 4], keys: &[[u8; 4]; 12], con: &[usize; 4], offset: usize) {
        for i in 0..4 {
            for j in 0..4 {
                rows[i][j] ^= keys[offset + i][con[j]];
            }
        }
    }

    fn block(&self, value: &[u8; 16]) -> [u8; 16] {
        let mut rows = [[0u8; 4]; 4];
        for i in 0..4 {
            rows[i].copy_from_slice(&value[i * 4..i * 4 + 4]);
        }
        Self::add_key(&mut rows, &self.keys, &self.con, 0);
        for round in 1..=2usize {
            let mut before = [[0u8; 4]; 4];
            for i in 0..4 {
                for j in 0..4 {
                    before[i][j] = self.sbox[rows[i][j] as usize];
                }
            }
            let mut flat = [0u8; 16];
            for i in 0..4 {
                flat[i * 4..i * 4 + 4].copy_from_slice(&before[self.con[i]]);
            }
            let mut next = [[0u8; 4]; 4];
            for i in 0..4 {
                for j in 0..4 {
                    next[i][j] = flat[self.order[i * 4 + j]];
                }
            }
            rows = next;
            if round == 1 {
                let old = rows;
                for i in 0..4 {
                    for j in 0..4 {
                        rows[i][j] = old[i][self.con[j]];
                    }
                }
                aes_mix(&mut rows);
            }
            Self::add_key(&mut rows, &self.keys, &self.con, round * 4);
        }
        for i in 0..4 {
            for j in 0..4 {
                rows[i][j] ^= self.keys[4 + i][j];
            }
        }
        let mut out = [0u8; 16];
        for i in 0..4 {
            out[i * 4..i * 4 + 4].copy_from_slice(&rows[i]);
        }
        out
    }

    fn encrypt(&self, source: &[u8], iv: &[u8; 16]) -> Result<Vec<u8>, String> {
        if source.len() < 248 {
            return Err("V5 carrier 至少需要 248 字节".to_string());
        }
        const WIRE: [usize; 8] = [6, 5, 3, 4, 2, 7, 1, 0];
        const COMPACT: [usize; 8] = [1, 7, 3, 6, 2, 0, 4, 5];
        let mut plaintext = [0u8; 32];
        for i in 0..31 {
            for j in 0..8 {
                plaintext[i] |= (((source[i * 8 + j] >> WIRE[j]) & 1) << COMPACT[j]) as u8;
            }
        }
        plaintext[31] = 1;
        let mut xored = [0u8; 16];
        for j in 0..16 {
            xored[j] = plaintext[j] ^ iv[j];
        }
        let first = self.block(&xored);
        for j in 0..16 {
            xored[j] = plaintext[16 + j] ^ first[j];
        }
        let second = self.block(&xored);
        let mut key = [0u8; 32];
        key[..16].copy_from_slice(&first);
        key[16..].copy_from_slice(&second);
        let mut output = source.to_vec();
        for i in 0..31 {
            for j in 0..8 {
                let at = i * 8 + j;
                output[at] = (output[at] & !(1u8 << WIRE[j]))
                    | (((key[i] >> COMPACT[j]) & 1) << WIRE[j]);
            }
        }
        let mut out = Vec::with_capacity(1 + output.len());
        out.push(key[31]);
        out.extend_from_slice(&output);
        Ok(out)
    }
}

fn put_varint(out: &mut Vec<u8>, mut value: u64) {
    while value > 127 {
        out.push((value & 127) as u8 | 128);
        value >>= 7;
    }
    out.push(value as u8);
}

fn pb_sint(out: &mut Vec<u8>, tag: u64, value: i64) {
    put_varint(out, tag * 8);
    let zigzag = if value < 0 {
        value.unsigned_abs() * 2 - 1
    } else {
        value as u64 * 2
    };
    put_varint(out, zigzag);
}

fn pb_bytes(out: &mut Vec<u8>, tag: u64, bytes: &[u8]) {
    if bytes.is_empty() {
        return;
    }
    put_varint(out, tag * 8 + 2);
    put_varint(out, bytes.len() as u64);
    out.extend_from_slice(bytes);
}

fn pb_float0(out: &mut Vec<u8>, tag: u64) {
    put_varint(out, tag * 8 + 5);
    out.extend_from_slice(&[0u8; 4]);
}

fn scaled_rand(u: u32, n: u32) -> u32 {
    ((u as u64 * n as u64) >> 32) as u32
}

/// V5 medusa 头：复用 key_hash / xmxor，逐字段对齐 JS proto 编码与随机数消耗顺序。
#[allow(clippy::too_many_arguments)]
pub(crate) fn medusa_v5(
    query_hash: &[u8; 32],
    f13: &[u8; 20],
    ts: u32,
    who: &[(String, String)],
    field21: u16,
    now: u64,
    started_ms: u64,
    device_token: &str,
    rand: &mut dyn FnMut() -> u32,
) -> Result<String, String> {
    let field = |key: &str| {
        who.iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.as_str())
            .unwrap_or("")
    };
    let flags = [0u8; 8];
    let brand = match field("device_brand") {
        "" => "HONOR",
        value => value,
    };
    let device_type = field("device_type");
    let device_id = field("device_id");
    let os_version = field("os_version");
    let channel = field("channel");
    let version_name = field("version_name");

    let mut device = Vec::new();
    pb_sint(&mut device, 1, 1);
    pb_sint(&mut device, 2, 2);
    pb_bytes(&mut device, 3, b"8662");
    pb_bytes(&mut device, 4, device_id.as_bytes());
    pb_bytes(&mut device, 5, device_token.as_bytes());
    pb_bytes(&mut device, 6, b"!noperm!");
    pb_sint(&mut device, 7, -888_888);
    pb_sint(&mut device, 8, -888_888);
    pb_sint(&mut device, 9, 3);
    pb_sint(&mut device, 10, -888_888);
    pb_bytes(&mut device, 11, b"!notset!");
    pb_bytes(&mut device, 12, b"Asia/Shanghai,8");
    pb_bytes(&mut device, 13, b"zh_CN");
    pb_sint(&mut device, 14, 4);
    for tag in 16..=21u64 {
        pb_float0(&mut device, tag);
    }
    pb_bytes(&mut device, 22, os_version.as_bytes());
    pb_sint(&mut device, 23, 41);
    pb_sint(&mut device, 24, 36);
    pb_sint(&mut device, 25, started_ms as i64);
    pb_sint(&mut device, 26, started_ms as i64);
    pb_sint(&mut device, 27, started_ms as i64);
    pb_sint(&mut device, 28, now as i64);
    pb_sint(&mut device, 29, -1);
    pb_bytes(&mut device, 30, device_type.as_bytes());
    pb_bytes(&mut device, 31, brand.as_bytes());
    pb_bytes(&mut device, 32, device_type.as_bytes());
    pb_bytes(&mut device, 33, device_type.as_bytes());
    pb_bytes(&mut device, 34, brand.as_bytes());
    pb_bytes(&mut device, 35, brand.as_bytes());
    pb_bytes(&mut device, 36, brand.as_bytes());
    pb_sint(&mut device, 38, 31);

    let env_launch = 100 + scaled_rand(rand(), 21);
    let env_pid = 10001 + scaled_rand(rand(), 2000);
    let mut env = Vec::new();
    pb_sint(&mut env, 1, env_launch as i64);
    pb_sint(&mut env, 2, 247_235_599);
    pb_sint(&mut env, 3, 247_235_596);
    pb_sint(&mut env, 5, 7);
    pb_bytes(&mut env, 6, b"v04.10.03.04-bugfix");
    pb_sint(&mut env, 7, env_pid as i64);
    pb_bytes(&mut env, 8, channel.as_bytes());
    pb_bytes(&mut env, 12, &device);
    let mut time_proto = Vec::new();
    pb_sint(&mut time_proto, 1, ts as i64);
    pb_sint(&mut time_proto, 2, -2);
    pb_sint(&mut time_proto, 4, 200);
    pb_bytes(&mut env, 13, &time_proto);
    pb_bytes(&mut env, 14, version_name.as_bytes());

    let msg_rand = rand();
    let mut nested = Vec::new();
    pb_sint(&mut nested, 1, 305);
    pb_sint(&mut nested, 2, 4);
    pb_sint(&mut nested, 3, 694_367);
    pb_sint(&mut nested, 5, 1_621_072_674);
    let mut message = Vec::new();
    pb_bytes(&mut message, 1, magic());
    pb_sint(&mut message, 2, 5);
    pb_sint(&mut message, 3, msg_rand as i64);
    pb_bytes(&mut message, 4, b"8662");
    pb_bytes(&mut message, 5, device_id.as_bytes());
    pb_bytes(&mut message, 6, b"646637794");
    pb_bytes(&mut message, 7, version_name.as_bytes());
    pb_bytes(&mut message, 8, b"v04.10.03-ml-android");
    pb_sint(&mut message, 9, 0x040a_0300);
    pb_bytes(&mut message, 10, &flags);
    pb_sint(&mut message, 12, ts as i64);
    pb_bytes(&mut message, 13, f13);
    pb_bytes(&mut message, 14, &query_hash[..6]);
    pb_bytes(&mut message, 15, &nested);
    pb_bytes(&mut message, 16, device_token.as_bytes());
    pb_sint(&mut message, 17, ts as i64);
    pb_bytes(&mut message, 20, b"none");
    pb_sint(&mut message, 21, field21 as i64);
    pb_bytes(&mut message, 23, &env);
    pb_bytes(
        &mut message,
        24,
        br#"{"cmr":16777216,"cmr2":16777216,"un_h":11,"vpn":0,"kd":0,"dyn":"","do":1,"tk":true}"#,
    );

    let nonce = rand();
    let (hash, seed) = key_hash(sign_key(), nonce);
    let mut transformed = Vec::with_capacity(8 + message.len());
    transformed.extend_from_slice(&flags);
    transformed.extend_from_slice(&xmxor(&message, &hash));
    transformed.reverse();
    for (i, byte) in transformed.iter_mut().enumerate() {
        *byte ^= seed[(!i) & 3];
    }
    let check = 0x1800_0001u32
        | (((query_hash[0] & 63) as u32) << 14)
        | (((f13[0] & 63) as u32) << 8);
    let packed_rand = rand();
    let mut packed = Vec::with_capacity(1 + 4 + 4 + transformed.len() + 2);
    packed.push(0xca);
    packed.extend_from_slice(&packed_rand.to_le_bytes());
    packed.extend_from_slice(&check.to_le_bytes());
    packed.extend_from_slice(&transformed);
    packed.push((nonce >> 16) as u8);
    packed.push((nonce >> 24) as u8);

    let key_left: [u8; 16] = md5_bytes(&sign_key()[..16]);
    let iv: [u8; 16] = md5_bytes(&sign_key()[16..]);
    let encrypted = CarrierV5::new(&key_left, ts).encrypt(&packed, &iv)?;

    let mut prefix = Vec::with_capacity(20);
    prefix.extend_from_slice(&5u32.to_le_bytes());
    prefix.extend_from_slice(magic());
    let time = ts.to_le_bytes();
    for (i, byte) in prefix.iter_mut().enumerate() {
        *byte ^= time[i & 3];
    }
    let mut out = Vec::with_capacity(prefix.len() + 4 + encrypted.len());
    out.extend_from_slice(&prefix);
    out.push(nonce as u8);
    out.push((nonce >> 8) as u8);
    out.push(0);
    out.push(1);
    out.extend_from_slice(&encrypted);
    Ok(BASE64_STD.encode(out))
}

/// V5 helios 头（文本 `{ts}-646637794-8662`，区别 legacy 的 1588093228）。
pub fn helios_v5(ts: u32, nonce: u32) -> String {
    let mut data = Vec::with_capacity(8);
    data.extend_from_slice(&nonce.to_le_bytes());
    data.extend_from_slice(b"8662");
    let ascii = hex_lower(&md5_bytes(&data));
    let ab = ascii.as_bytes();
    let mut words: VecDeque<u64> = (0..4)
        .map(|i| {
            let mut chunk = [0u8; 8];
            chunk.copy_from_slice(&ab[i * 8..i * 8 + 8]);
            u64::from_le_bytes(chunk)
        })
        .collect();
    let mut table = Vec::with_capacity(35);
    let mut b0 = words.pop_front().unwrap_or(0);
    let mut b8 = words.pop_front().unwrap_or(0);
    table.push(b0);
    for i in 0..34u64 {
        let value = (b8.rotate_right(8).wrapping_add(b0)) ^ i;
        words.push_back(value);
        let next = value ^ b0.rotate_right(61);
        table.push(next);
        b0 = next;
        b8 = words.pop_front().unwrap_or(0);
    }
    let mut buf = format!("{}-646637794-8662", ts).into_bytes();
    let padding = 16 - buf.len() % 16;
    buf.extend(std::iter::repeat(padding as u8).take(padding));
    let mut output = Vec::with_capacity(buf.len());
    for chunk in buf.chunks_exact(16) {
        let mut ca = [0u8; 8];
        let mut cb = [0u8; 8];
        ca.copy_from_slice(&chunk[0..8]);
        cb.copy_from_slice(&chunk[8..16]);
        let mut a = u64::from_le_bytes(ca);
        let mut b = u64::from_le_bytes(cb);
        for i in 0..34 {
            b = table[i] ^ a.wrapping_add(b.rotate_right(8));
            a = b ^ a.rotate_right(61);
        }
        output.extend_from_slice(&a.to_le_bytes());
        output.extend_from_slice(&b.to_le_bytes());
    }
    let mut out = Vec::with_capacity(4 + output.len());
    out.extend_from_slice(&nonce.to_le_bytes());
    out.extend_from_slice(&output);
    BASE64_STD.encode(out)
}

pub struct SignedV5 {
    pub url: String,
    pub headers: Vec<(&'static str, String)>,
}

#[allow(clippy::too_many_arguments)]
fn sign_playback_v5_with(
    base: &str,
    values: &[(String, String)],
    body: Option<&[u8]>,
    now: u64,
    field21: u16,
    device_token: &str,
    started_ms: u64,
    rand: &mut dyn FnMut() -> u32,
) -> Result<SignedV5, String> {
    validate_base(base)?;
    if now > (1u64 << 53) - 1 || now / 1000 > 0x7fff_ffff {
        return Err("V5 now 超出毫秒时间戳范围".to_string());
    }
    let mut who = validate_values(values)?;
    if let Some(body) = body {
        if body.len() < 18
            || body.len() > 2 * 1024 * 1024
            || body[0] != 0x1f
            || body[1] != 0x8b
            || body[2] != 8
        {
            return Err("V5 body 必须是受限长度的 gzip 数据".to_string());
        }
        validate_gzip(body)?;
    }
    let ts = (now / 1000) as u32;
    let body_hash = match body {
        Some(b) => md5_bytes(b),
        None => md5_bytes(&[]),
    };
    if let Some(entry) = who.iter_mut().find(|(k, _)| k == "ts") {
        entry.1 = ts.to_string();
    }
    for offset in 0..1024u64 {
        let ticket = (now + offset).to_string();
        let mut pairs: Vec<(String, String)> = Vec::with_capacity(who.len() + 1);
        let mut has_ticket = false;
        for (key, value) in &who {
            if key == "_rticket" {
                pairs.push((key.clone(), ticket.clone()));
                has_ticket = true;
            } else {
                pairs.push((key.clone(), value.clone()));
            }
        }
        if !has_ticket {
            pairs.push(("_rticket".to_string(), ticket));
        }
        let query = pairs
            .iter()
            .map(|(k, v)| format!("{}={}", encode(k), encode(v)))
            .collect::<Vec<_>>()
            .join("&");
        let query_hash = sm3(query.as_bytes());
        if branch_v5(&query_hash, &body_hash, ts) != 12 {
            continue;
        }
        let f13 = hash_f13(&query_hash, &body_hash, ts)?;
        // 随机数消耗顺序与 JS 一致：先 helios，再 medusa
        let helios = helios_v5(ts, rand());
        let medusa = medusa_v5(
            &query_hash,
            &f13,
            ts,
            &who,
            field21,
            now,
            started_ms,
            device_token,
            rand,
        )?;
        let mut headers = vec![
            ("x-khronos", ts.to_string()),
            ("x-helios", helios),
            ("x-medusa", medusa),
        ];
        if body.is_some() {
            headers.push(("x-ss-stub", hex_lower(&body_hash).to_ascii_uppercase()));
        }
        return Ok(SignedV5 {
            url: format!("{}?{}", base, query),
            headers,
        });
    }
    Err("无法在 1024 个 ticket 内选中 V5 签名分支".to_string())
}

pub fn sign_playback_v5(
    base: &str,
    values: &[(String, String)],
    body: Option<&[u8]>,
    now: u64,
    field21: u16,
) -> Result<SignedV5, String> {
    sign_playback_v5_with(
        base,
        values,
        body,
        now,
        field21,
        device_token(),
        process_started_ms(),
        &mut random32,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIXED_STARTED: u64 = 1_766_200_000_000;
    const FIXED_TOKEN: &str = "AQUFBQUFBQUFBQUFBQUFBQUFB";

    fn pairs(items: &[(&str, &str)]) -> Vec<(String, String)> {
        items
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    fn device_key_values(version_code: &str, version_name: &str) -> Vec<(String, String)> {
        pairs(&[
            ("aid", "8662"),
            ("app_name", "novelread"),
            ("version_code", version_code),
            ("version_name", version_name),
            ("update_version_code", version_code),
            ("manifest_version_code", version_code),
            ("os", "android"),
            ("ssmix", "a"),
            ("channel", "update_64"),
            ("device_platform", "android"),
            ("device_type", "25053RT47C"),
            ("device_brand", "Redmi"),
            ("os_version", "16"),
            ("os_api", "36"),
            ("ac", "wifi"),
            ("language", "zh"),
            ("host_abi", "arm64-v8a"),
            ("iid", "8000000000000000002"),
            ("cdid", "2d7e5a1b-9c3f-4e6a-8b1d-5f2a3c4e6b7d"),
            ("device_id", "7000000000000000001"),
        ])
    }

    fn profile_values() -> Vec<(String, String)> {
        device_key_values("74532", "7.4.5.32")
    }

    fn tab_values() -> Vec<(String, String)> {
        let mut v = device_key_values("74732", "7.4.7.32");
        v.extend(pairs(&[
            ("video_id", "7716027118269778969"),
            ("video_id_type", "0"),
            ("device_level", "1"),
            ("need_all_video_definition", "1"),
            ("need_mp4_align", "0"),
            ("use_os_player", "0"),
            ("video_platform", "1024"),
            ("source", "0"),
            ("from_video_id", ""),
        ]));
        v
    }

    const RAW12: [u32; 12] = [
        305_419_896, 322_262_905, 339_105_914, 355_948_923, 372_791_932, 389_634_941,
        406_477_950, 423_320_959, 440_163_968, 457_006_977, 473_849_986, 490_692_995,
    ];

    struct SeqRand {
        values: &'static [u32],
        index: usize,
    }

    impl SeqRand {
        fn new(values: &'static [u32]) -> Self {
            Self { values, index: 0 }
        }

        fn next(&mut self) -> u32 {
            let value = self.values[self.index];
            self.index += 1;
            value
        }
    }

    #[test]
    fn encode_matches_js_golden() {
        let cases = [
            ("hello world", "hello%20world"),
            ("a*b~c", "a*b~c"),
            ("!'()", "%21%27%28%29"),
            ("红果 短剧+1/2", "%E7%BA%A2%E6%9E%9C%20%E7%9F%AD%E5%89%A7%2B1%2F2"),
            ("a=b&c", "a%3Db%26c"),
            ("plain-123_ok.dot", "plain-123_ok.dot"),
        ];
        for (input, expected) in cases {
            assert_eq!(encode(input), expected, "encode({})", input);
        }
    }

    #[test]
    fn branch_and_f13_match_js_golden() {
        let query = sm3(b"test-query-v5");
        let body = md5_bytes(b"body-v5");
        assert_eq!(
            hex_lower(&query),
            "c14ab8a80f5f935b746324190ed817c0292c1309298e0095c5f3028417f5d733"
        );
        assert_eq!(hex_lower(&body), "1ea5d06660860d6c6b2ab2067ab8ee02");
        for (ts, expected) in [
            (1_700_000_000u32, 4u32),
            (1_766_300_000, 0),
            (1_766_300_123, 11),
        ] {
            assert_eq!(branch_v5(&query, &body, ts), expected, "branch ts={}", ts);
        }
        assert_eq!(branch_v5(&query, &body, 1_700_000_011), 12);
        let f13 = hash_f13(&query, &body, 1_700_000_011).unwrap();
        assert_eq!(hex_lower(&f13), "4cbedae4222a7c41d1fe1d4e88319b2e77fb2086");
        assert!(hash_f13(&query, &body, 1_700_000_000).is_err());
    }

    #[test]
    fn carrier_encrypt_matches_js_golden() {
        let key = md5_bytes(b"carrier-key-v5");
        let iv = md5_bytes(b"carrier-iv-v5");
        assert_eq!(hex_lower(&key), "174a7f9bbb0457bdd77c41d34b3b8959");
        assert_eq!(hex_lower(&iv), "750f842feeaaddc52c639938220ea0fc");
        let mut source = vec![0u8; 260];
        for (i, b) in source.iter_mut().enumerate() {
            *b = ((i * 37 + 11) & 255) as u8;
        }
        let out = CarrierV5::new(&key, 1_700_000_011)
            .encrypt(&source, &iv)
            .unwrap();
        let golden = concat!(
            "a54b105d7a9bc4eb0e737875b2c76c13365ba0a5daeb943b5ec388c5e2133c6187abf0fd0a3fe48bafd3d81552670cb3d7bb20456a8bb4dbfe23486d82b35c0",
            "1264b7095badb042b4e33b8b5f203ac5376dbc0ed1a2f547b9e83e80522577ca3c6eb103d5a7ba4c9ef53185d92a3ccf3167b6085bacb74193e6388a5c2f31c4",
            "3678bb0ddfa1f446b8ef3f8fd22436c91b6db20255a6b14b9de43084d62973ce3066b707d9abfe4092e53789dc2e70c31573ba0cdea0bb4597ea3e8ed1237dc8",
            "1a7cbf01d2a5f04a9cef3383562832cd3f65b60659aab54f91e434885a2d3fc23472b90bddaffa4496ed398d502274c7197fbc00d2a4ff49bbee3082d52779cc1e60b30557a"
        );
        assert_eq!(hex_lower(&out), golden);
    }

    #[test]
    fn xmxor_matches_v5_golden() {
        let data = b"hello-medusa-v5-payload-0123456789!";
        let key = [0x5au8; 32];
        assert_eq!(
            hex_lower(&xmxor(data, &key)),
            "f492a78bbfcbd6c3c418754afb145679cb76ba520280f2acce9b1e36efae279a4fe5c4"
        );
    }

    #[test]
    fn helios_matches_js_golden() {
        assert_eq!(
            helios_v5(1_700_000_000, 0x1111_1111),
            "EREREdiqR3D13Poe8PrU9SPy7+F1jfXrr0vIucQ9Lnc3ILjY"
        );
    }

    #[test]
    fn medusa_matches_js_golden() {
        let query = sm3(b"test-query-v5");
        let body = md5_bytes(b"body-v5");
        let f13 = hash_f13(&query, &body, 1_700_000_011).unwrap();
        let who = profile_values();
        let mut rand = SeqRand::new(&[
            0x9e37_79b9, 0x85eb_ca6b, 0xc2b2_ae35, 0x27d4_eb2f, 0x1656_67b1,
        ]);
        let out = medusa_v5(
            &query,
            &f13,
            1_700_000_011,
            &who,
            369,
            1_700_000_011_123,
            FIXED_STARTED,
            FIXED_TOKEN,
            &mut || rand.next(),
        )
        .unwrap();
        assert_eq!(rand.index, 5);
        let golden = concat!(
            "DvFTZSa6HK9ChF4mNET9SSmcnzMv6wABzcqRZ0YSAUwAGGDx5UXX4KjjqxlMF9dbDF7EBb2Wc099YuNEWZHQVslq5faP6JtjEFT7cPKk35XrzdThbUn9zWOA6BOs+Dz8viFGH1liJQvurF",
            "2PfXD7tNJPnBhr1PoOHMXUyAtT/p1lZttBb7Ha7vbD3Pd1Awck5+nxou7M0Bw+wzT2rS34ZJ23+vj/htwfUt1OUBQjgmFpn3PpwXHIu51553OOiJ5wXsFMzIvBfHXsxY9VtH1QSZxGEsWvbW+e6+Ai6p4LN",
            "dwrPiz9mIITC1so2JJ7yIK9ngrl5waW20840TrsPsLP6d+Nhcfuu7XHIyda3LCJhLDwOrKSBHyUfb7H/4c1sGkCJK2HfIVXoLX0f6WFJ+406TH9uEWUZD5aMxmOwNNEEol1By/Ew2GGCuUIz/yq2vQsqn2dbLfMatGHlnbWg/8HwZD",
            "Gk9FcHsueDgljlyYV5ubh5Cohil5EPRLiNZmAVD4lnFnOhM095maNHa7fvU0yyHfD01yb+o4o5ymciGsaqf31EFtIFWCcPbzVAg94I1IOIglykKM2NFZ+q5nuODC5MNsDPfA0uuLsTYS7U42gvZslg4NnQcrh8B+dueHWtfgdTyIs",
            "xGqThcxKc6XzQg+BJAHib+Ry+FiDc81CCpXAh3k7Lt1B8yzfyLCOX0XB6sc6152kf3m5wUnYVJ+cGx5KYoBzGaMVRos/PASPnXLzI6JDbH+Kwpk4HFPmM265rnBlWBrzIH/NCxVMH/lMBW78CF4KUp7PbZMRE3+3cp2o4GHJkO4U",
            "mcPIZv/DlmaYAyVHoECRz1py8mjV8GkYNkCxdVqnoyM/5a69JfjoXdUH75GNFwG2wTf4TmPsReWXoX/H/z/v+bX3skyhvX/fojq0+V8K//lfCv/UJw=="
        );
        assert_eq!(out, golden);
    }

    #[test]
    fn sign_with_body_matches_js_golden() {
        let body_hex = concat!(
            "1f8b080000000000000a558f416e84300c45efe2350b82d030e42a556599b141564d12251934ed88bb576d2955b7ff3ffbe93f61d20f4c946905ff0496",
            "4a6a986811dc24178d017cdb00cba63741934d0cbc6b80b5d06482accb82a552053f9315f96b36658998c5a80a4e31be9d44106124b30361993568fd56d57cff",
            "05d6d423992ee1bcbb17c1583019bd4bfe9716c99b64e450cef8e77732aa73cc2b78d776fddec0aa0fe143ac8c2ba5afd9ae6d7bf02f300ceed2768373d7ee320ec375",
            "bc8cf0ba37c019cb4d828087c3be7f023cdfa2e439010000"
        );
        let body = hex_to_bytes(body_hex);
        let mut rand = SeqRand::new(&RAW12);
        let signed = sign_playback_v5_with(
            "https://api5-normal-sinfonlineb.fqnovel.com/novel/player/multi_video_model/player/v1",
            &profile_values(),
            Some(&body),
            1_766_300_000_123,
            369,
            FIXED_TOKEN,
            FIXED_STARTED,
            &mut || rand.next(),
        )
        .unwrap();
        assert_eq!(rand.index, 6, "成功分支消耗 helios 1 + medusa 5 个随机数");
        assert_eq!(
            signed.url,
            concat!(
                "https://api5-normal-sinfonlineb.fqnovel.com/novel/player/multi_video_model/player/v1?",
                "aid=8662&app_name=novelread&version_code=74532&version_name=7.4.5.32&update_version_code=74532",
                "&manifest_version_code=74532&os=android&ssmix=a&channel=update_64&device_platform=android",
                "&device_type=25053RT47C&device_brand=Redmi&os_version=16&os_api=36&ac=wifi&language=zh",
                "&host_abi=arm64-v8a&iid=8000000000000000002&cdid=2d7e5a1b-9c3f-4e6a-8b1d-5f2a3c4e6b7d",
                "&device_id=7000000000000000001&_rticket=1766300000128"
            )
        );
        assert_eq!(signed.headers.len(), 4);
        assert_eq!(signed.headers[0], ("x-khronos", "1766300000".to_string()));
        assert_eq!(
            signed.headers[1],
            ("x-helios", "eFY0EvgtmgBMbGIeEguew4ORZGitBYbJ3eJRIXKcBs0T2/wM".to_string())
        );
        assert_eq!(
            signed.headers[3],
            ("x-ss-stub", "E9AB86C9F04A19334777DDD08639D92C".to_string())
        );
        let medusa = concat!(
            "ZZlHaU3SCKMp7EoqXyzpRUL0iz98WgABAcp9WzkTAZUEGN8eTY0e4wQlV0LLK3xZqldwEBu8mMnfvcy6TtIdRg1cNmHplRfLg+C0kYmsYpuzIdEEgv0JJcdVoF7VHEZ+xPIZpYj4I858BUTMBSYtK4Vqbgu+Qyuop0BnGZGJgjP4gVF/LZ8NR3EGYbxXw2fay6MmSc1ZUy33APXR0t+CsRUPKDC1getzdCMwPQ/DXgY2S7UEu+759JDz742UyB6D2Yh35EbSufvp6f/N0aVH0ONxjEEeY6YnFL1we4Np4wm4pEajzvWsUXx9+sd0uy7MpBk9e5/JMALvG7t7oDsOhQpICEnP2hpeqoIQG7+oXK5VARBygv0q+hZ7LYJ2jfvwq4iXqNLoXrKoeeh6Et7G6fteTP1KrP7tqPqlBj2ME+ynpvPhg6hgg3n3gxncggBuPfVs1CINeTMGucFyaiX4H+7yK3qYsg4jPWBmlqI2TrP+41PQs49NmxdS9I1hif+1QcBF2E/zPYUWZLY/REW3X3e5LIo52OXSR6vnzl2rqquvpv9S9PVbfbBP5+pfeeOwvaJ96fwSVEwzcjA76GWTTwF4Zx+Y2rlrvXH79GTd4ydK/i3eyKqpr1r6Ka5ZwXwMckDc59gMi0Q7Wt/ppe1xIPaXRDN2VZ9bh2A3TeH25aWI2bro1ucL+i6WIqmUGxk6nmQNogMm7vDSzzmvmBM927PxcOfvI8KXjX/E4auW4z7MUupbYIq2QPoJ6jpj/QDKfF7Kw+C72evW5IK6PlBg09mRPG+liSbLbFzax5SAHt3LjQ3AxwTsB13/yNtQbjqhU3tiuaNAGoTH2uuVdfFT0BEfsNvS5fA6X2SVo1CF9PINk+L1YTN8EcPDNZMtEjS5pw022WRuiUsKWoALj9cX/j/Q//4/0P84Fg=="
        );
        assert_eq!(signed.headers[2], ("x-medusa", medusa.to_string()));
    }

    #[test]
    fn sign_without_body_matches_js_golden() {
        let mut rand = SeqRand::new(&RAW12);
        let signed = sign_playback_v5_with(
            "https://api5-normal-sinfonlineb.fqnovel.com/reading/bookapi/video_tab/multi_video_model/v1/",
            &tab_values(),
            None,
            1_766_300_000_123,
            369,
            FIXED_TOKEN,
            FIXED_STARTED,
            &mut || rand.next(),
        )
        .unwrap();
        assert_eq!(rand.index, 6, "成功分支消耗 helios 1 + medusa 5 个随机数");
        assert_eq!(
            signed.url,
            concat!(
                "https://api5-normal-sinfonlineb.fqnovel.com/reading/bookapi/video_tab/multi_video_model/v1/?",
                "aid=8662&app_name=novelread&version_code=74732&version_name=7.4.7.32&update_version_code=74732",
                "&manifest_version_code=74732&os=android&ssmix=a&channel=update_64&device_platform=android",
                "&device_type=25053RT47C&device_brand=Redmi&os_version=16&os_api=36&ac=wifi&language=zh",
                "&host_abi=arm64-v8a&iid=8000000000000000002&cdid=2d7e5a1b-9c3f-4e6a-8b1d-5f2a3c4e6b7d",
                "&device_id=7000000000000000001&video_id=7716027118269778969&video_id_type=0&device_level=1",
                "&need_all_video_definition=1&need_mp4_align=0&use_os_player=0&video_platform=1024",
                "&source=0&from_video_id=&_rticket=1766300000132"
            )
        );
        assert_eq!(signed.headers.len(), 3);
        assert_eq!(signed.headers[0], ("x-khronos", "1766300000".to_string()));
        let medusa = concat!(
            "ZZlHaU3SCKMp7EoqXyzpRUL0iz98WgABlspdUykXAUgOWMEIw5/Y5WsS5tPGckEZbWle8yb0/SpmpZagqP+uqsuwrSFQoBlQXO12nPPmOpnro488wbcad7vIM79/HnypsbzXrP5KTAGriHigugPPI2c1dMzaH0WBwaSpy8XhPeC8Gs4KC1uZIS8QsgFr6xItHpKBxzSYNkeomnVlmN/7VTfG4RVs0oC7WsDl7edEF8kRYllfNYhpFHZuvr0SLIsJCZ5WkvS1VDla9qgLOKgWU46XsBPYmzdNptDtIszYga/iwOzrFnuAsr6Mthy+2q9j2C96VltcyCwmuWf7cD3ugsMLeh7XQc5Bp4UkuZ4HojinIDdqa7q5o23JUQ9Gh5uJAKzrp16JyWGjjEzgujUhARcBWg7bM7MebCmH2OkEg+BXLX8c8PaHbj/oMb0noczpVT+iaJH8ZSJ6RRI46/fvedbtK0FBsW8v/Hp1CGX66yIR7bbl//6KljwOcX15WZH26UbZujDudrJmNGR52GtabpPvOux0FDjwA+shOCy+dUAvyxRQ8cPpht0viTljxxLRWaSpTe02Clr1MnB5ujnHIUZ8jEwvsIU8U3ERozSKKSKYZccG4LNJw9naqcr6INA29wZpAHQCV6igOnl8by4lQ6FMz5qGe5618Q1CtdPPPgBOjFpA8zZmwJI12wc6yF1PeUTh5W0UZeI7votrDPO2Z82eoTpQc+HeJplqfjEj0PK9rZrd5CgnrnxTus4UqktHX8pTm5tIA1BxRnjP78tvDiYhSiytiibLbFzax5SAHt3LjQ3AxwTsB13/yNtQbjqhU3tiuaNAGoTH2uuVdfFT0BEfsNvS5fA6X2SVo1CF9PINk+L1YTN8EcPDNZMtEjS5pw022WRuiUsKWoALj9dH/j/Q//4/0P84Fg=="
        );
        assert_eq!(signed.headers[2], ("x-medusa", medusa.to_string()));
    }

    #[test]
    fn rejects_unsafe_inputs() {
        let values = profile_values();
        let mut noop = || 1u32;
        let mut bad = |base: &str, values: &[(String, String)], body: Option<&[u8]>, now: u64| {
            sign_playback_v5_with(
                base,
                values,
                body,
                now,
                369,
                FIXED_TOKEN,
                FIXED_STARTED,
                &mut noop,
            )
            .is_err()
        };
        assert!(bad("http://x.test/a", &values, None, 1_766_300_000_000));
        assert!(bad("https://u:p@x.test/a", &values, None, 1_766_300_000_000));
        assert!(bad("https://x.test:8443/a", &values, None, 1_766_300_000_000));
        assert!(bad("https://x.test/a?b=1", &values, None, 1_766_300_000_000));
        assert!(bad("https://x.test/a", &values, None, 2_147_483_648_000));
        assert!(bad(
            "https://x.test/a",
            &values,
            Some(&[0x1f, 0x8b, 8, 0]),
            1_766_300_000_000
        ));
        let mut bad_aid = values.clone();
        bad_aid.iter_mut().find(|(k, _)| k == "aid").unwrap().1 = "1".to_string();
        assert!(bad("https://x.test/a", &bad_aid, None, 1_766_300_000_000));
        let mut bad_id = values.clone();
        bad_id.iter_mut().find(|(k, _)| k == "device_id").unwrap().1 = "0123".to_string();
        assert!(bad("https://x.test/a", &bad_id, None, 1_766_300_000_000));
    }

}
