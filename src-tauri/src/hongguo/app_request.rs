//! 红果 App 端 Medusa Protobuf 组包与完整签名头生成（纯 Rust）。
//! 移植自 src/native/app-source.js 的 proto / deviceProto / buildMedusa。
#![allow(dead_code)]

use base64::{engine::general_purpose::STANDARD as BASE64_STD, Engine as _};

use super::app_hash::hash_f13;
use super::app_medusa::{key_hash, xmxor, AesV3};
use super::app_sign::{helios_with_random, x_gorgon_8404};
use super::sign::{md5_bytes, sm3};

const MEDUSA_SIGN_KEY: [u8; 32] = [
    0x8e, 0xbd, 0xfa, 0x38, 0x06, 0xec, 0xc5, 0xce, 0xe7, 0x94, 0x23, 0xe6, 0x02, 0x9e, 0xd8, 0x25,
    0x40, 0xbc, 0x22, 0x18, 0xbb, 0x7e, 0xae, 0xf7, 0x1c, 0xb6, 0x91, 0xf7, 0xaa, 0x8a, 0xa2, 0xf5,
];
const MEDUSA_AES_KEY: [u8; 16] = [
    0xf1, 0x59, 0x33, 0x76, 0x76, 0x6e, 0xa9, 0x8d, 0x34, 0xf3, 0x1b, 0x05, 0x7a, 0x9d, 0x5b, 0xe4,
];
const MEDUSA_AES_IV: [u8; 16] = [
    0x1f, 0xe1, 0x09, 0xa4, 0x12, 0x52, 0x83, 0xf4, 0x18, 0xde, 0x9e, 0x05, 0x1a, 0x96, 0x9e, 0x12,
];
const MEDUSA_DEVICE_ID_HEX: [u8; 16] = [
    0xf7, 0xe8, 0x5f, 0xfa, 0xd7, 0xd7, 0xdc, 0x3b, 0xd6, 0x2a, 0xc8, 0x70, 0x57, 0xcf, 0x61, 0x18,
];
const MEDUSA_VERSION_PREFIX: [u8; 20] = [
    0x03, 0x00, 0x00, 0x00, 0xf7, 0xe8, 0x5f, 0xfa, 0xd7, 0xd7, 0xdc, 0x3b, 0xd6, 0x2a, 0xc8, 0x70,
    0x57, 0xcf, 0x61, 0x18,
];

fn write_varint(mut n: u64, out: &mut Vec<u8>) {
    while n > 127 {
        out.push(((n & 127) | 128) as u8);
        n >>= 7;
    }
    out.push(n as u8);
}

#[inline]
fn zigzag(value: i64) -> u64 {
    if value < 0 {
        ((-(value as i128)) * 2 - 1) as u64
    } else {
        (value as u64) * 2
    }
}

fn pb_bytes(tag: u64, data: &[u8], out: &mut Vec<u8>) {
    if data.is_empty() {
        return;
    }
    write_varint((tag << 3) | 2, out);
    write_varint(data.len() as u64, out);
    out.extend_from_slice(data);
}

fn pb_str(tag: u64, s: &str, out: &mut Vec<u8>) {
    pb_bytes(tag, s.as_bytes(), out);
}

fn pb_sint(tag: u64, value: i64, out: &mut Vec<u8>) {
    write_varint(tag << 3, out);
    write_varint(zigzag(value), out);
}

fn pb_float(tag: u64, value: f32, out: &mut Vec<u8>) {
    write_varint((tag << 3) | 5, out);
    out.extend_from_slice(&value.to_le_bytes());
}

fn device_proto(device_id: &str, process_nonce: &str, process_started: i64) -> Vec<u8> {
    let mut b = Vec::with_capacity(160);
    pb_sint(1, 1, &mut b);
    pb_sint(2, 2, &mut b);
    pb_str(3, "8662", &mut b);
    pb_str(4, device_id, &mut b);
    pb_str(5, process_nonce, &mut b);
    pb_str(6, "!noperm!", &mut b);
    pb_sint(7, -888888, &mut b);
    pb_sint(8, -888888, &mut b);
    pb_sint(9, 3, &mut b);
    pb_sint(10, -888888, &mut b);
    pb_str(11, "!notset!", &mut b);
    pb_str(12, "Asia/Shanghai,8", &mut b);
    pb_str(13, "zh_CN", &mut b);
    pb_sint(14, 4, &mut b);
    for tag in 16..=21 {
        pb_float(tag, 0.0, &mut b);
    }
    pb_str(22, "16", &mut b);
    pb_sint(23, 41, &mut b);
    pb_sint(24, 36, &mut b);
    for tag in 25..=28 {
        pb_sint(tag, process_started, &mut b);
    }
    pb_sint(29, -1, &mut b);
    pb_str(30, "25053RT47C", &mut b);
    pb_str(31, "Redmi", &mut b);
    pb_str(32, "25053RT47C", &mut b);
    pb_str(33, "25053RT47C", &mut b);
    pb_str(34, "Xiaomi", &mut b);
    pb_str(35, "Redmi", &mut b);
    pb_str(36, "Redmi", &mut b);
    pb_sint(38, 31, &mut b);
    b
}

pub struct MedusaParams<'a> {
    pub query: &'a str,
    pub body: Option<&'a [u8]>,
    pub khronos: u32,
    pub device_id: &'a str,
    pub version_name: &'a str,
    pub process_nonce: &'a str,
    pub process_started: i64,
    pub message_rand: u32,
    pub env_launch: i64,
    pub env_pid: i64,
    pub random: u32,
    pub xm_rand: u32,
}

pub fn build_medusa(p: &MedusaParams<'_>) -> String {
    let body_md5 = match p.body {
        Some(b) => md5_bytes(b),
        None => [0u8; 16],
    };
    let query_sm3 = sm3(p.query.as_bytes());
    let ts = p.khronos.to_le_bytes();
    let query_body_ts = hash_f13(&query_sm3, &body_md5, &ts, p.khronos);

    let mut nested = Vec::with_capacity(32);
    pb_sint(1, 111, &mut nested);
    pb_sint(2, 10, &mut nested);
    pb_sint(3, 694367, &mut nested);
    pb_sint(5, 586952199, &mut nested);

    let mut env_sub = Vec::with_capacity(20);
    pb_sint(1, p.khronos as i64, &mut env_sub);
    pb_sint(2, -2, &mut env_sub);
    pb_sint(4, 200, &mut env_sub);

    let dev = device_proto(p.device_id, p.process_nonce, p.process_started);

    let mut env = Vec::with_capacity(256);
    pb_sint(1, p.env_launch, &mut env);
    pb_sint(2, 146331399, &mut env);
    pb_sint(3, 146331396, &mut env);
    pb_sint(5, 7, &mut env);
    pb_str(6, "v04.06.04.03-bugfix", &mut env);
    pb_sint(7, p.env_pid, &mut env);
    pb_bytes(12, &dev, &mut env);
    pb_bytes(13, &env_sub, &mut env);
    pb_str(14, p.version_name, &mut env);

    let mut qh_in = Vec::with_capacity(p.query.len() + 20);
    qh_in.extend_from_slice(p.query.as_bytes());
    qh_in.extend_from_slice(&body_md5);
    qh_in.extend_from_slice(b"none");
    let query_hash = sm3(&qh_in);

    let mut msg = Vec::with_capacity(512);
    pb_bytes(1, &MEDUSA_DEVICE_ID_HEX, &mut msg);
    pb_sint(2, 3, &mut msg);
    pb_sint(3, p.message_rand as i64, &mut msg);
    pb_str(4, "8662", &mut msg);
    pb_str(5, p.device_id, &mut msg);
    pb_str(6, "1588093228", &mut msg);
    pb_str(7, p.version_name, &mut msg);
    pb_str(8, "v04.06.04-ml-android", &mut msg);
    pb_sint(9, 67503104, &mut msg);
    pb_bytes(10, &[0x40, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00], &mut msg);
    pb_sint(12, p.khronos as i64, &mut msg);
    pb_bytes(13, &query_body_ts, &mut msg);
    pb_bytes(14, &query_sm3[0..6], &mut msg);
    pb_bytes(15, &nested, &mut msg);
    pb_str(16, p.process_nonce, &mut msg);
    pb_sint(17, p.khronos as i64, &mut msg);
    pb_bytes(19, &query_hash, &mut msg);
    pb_str(20, "none", &mut msg);
    pb_sint(21, 312, &mut msg);
    pb_bytes(23, &env, &mut msg);
    pb_str(
        24,
        r#"{"cmr":16777216,"cmr2":16777216,"un_h":1879194040,"vpn":0,"kd":0,"fkd":3672518972,"pd":-1872573247,"dyn":"","do":0,"tk":true}"#,
        &mut msg,
    );

    let (hash, seed) = key_hash(&MEDUSA_SIGN_KEY, p.random);
    let xored = xmxor(&msg, &hash);
    let mut transformed = Vec::with_capacity(8 + xored.len());
    transformed.extend_from_slice(&[0x40, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
    transformed.extend_from_slice(&xored);
    transformed.reverse();
    for i in 0..transformed.len() {
        transformed[i] ^= seed[(!i) & 3];
    }

    let check: u32 = (((query_sm3[0] & 63) as u32) << 14)
        | 0x1800_0001
        | (((query_body_ts[0] & 63) as u32) << 8);
    let mut packed = Vec::with_capacity(11 + transformed.len());
    packed.push(0x35);
    packed.extend_from_slice(&p.xm_rand.to_le_bytes());
    packed.extend_from_slice(&check.to_le_bytes());
    packed.extend_from_slice(&transformed);
    packed.push((p.random >> 16) as u8);
    packed.push((p.random >> 24) as u8);

    let encrypted = AesV3::new(&MEDUSA_AES_KEY, p.khronos).encrypt(&packed, &MEDUSA_AES_IV);

    let mut out = Vec::with_capacity(24 + encrypted.len());
    for chunk in MEDUSA_VERSION_PREFIX.chunks_exact(4) {
        let w = u32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]) ^ p.khronos;
        out.extend_from_slice(&w.to_le_bytes());
    }
    out.push((p.random & 255) as u8);
    out.push(((p.random >> 8) & 255) as u8);
    out.push(0);
    out.push(1);
    out.extend_from_slice(&encrypted);
    BASE64_STD.encode(&out)
}

pub fn build_app_security_headers(
    query: &str,
    body: Option<&[u8]>,
    khronos: u32,
    ticket: u64,
    device_id: &str,
    version_name: &str,
    seed: u64,
) -> Vec<(&'static str, String)> {
    let rand32 = |salt: u64| -> u32 {
        let x = seed.wrapping_mul(0x9e37_79b9_7f4a_7c15) ^ salt.wrapping_mul(0xbf58_476d_1ce4_e5b9);
        ((x ^ (x >> 30)) & 0xffff_ffff) as u32
    };
    let gorgon = x_gorgon_8404(query, body, khronos, (rand32(1) & 0xffff) as u16);
    let hl = helios_with_random(khronos, rand32(2));
    let nonce = format!("{:016x}", seed ^ (khronos as u64));
    let medusa = build_medusa(&MedusaParams {
        query,
        body,
        khronos,
        device_id,
        version_name,
        process_nonce: &nonce,
        process_started: khronos as i64,
        message_rand: rand32(3),
        env_launch: 100 + (rand32(4) % 21) as i64,
        env_pid: 10001 + (rand32(5) % 2000) as i64,
        random: rand32(6),
        xm_rand: rand32(7),
    });
    vec![
        ("x-ss-req-ticket", ticket.to_string()),
        ("x-tt-request-tag", "t=0;n=0".to_string()),
        ("sdk-version", "2".to_string()),
        ("passport-sdk-version", "50561".to_string()),
        ("x-xs-from-web", "0".to_string()),
        ("x-khronos", khronos.to_string()),
        ("x-ladon", BASE64_STD.encode(khronos.to_be_bytes())),
        ("x-argus", BASE64_STD.encode(khronos.to_le_bytes())),
        ("x-gorgon", gorgon),
        ("x-helios", hl),
        ("x-medusa", medusa),
        ("x-tt-dt", String::new()),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_valid_medusa_envelope_and_headers() {
        let headers = build_app_security_headers(
            "aid=8662&query=test&count=20",
            None,
            1_700_000_002,
            1_700_000_002_001,
            "1234567890123456789",
            "7.2.2.32",
            42,
        );
        let medusa = headers
            .iter()
            .find(|(k, _)| *k == "x-medusa")
            .map(|(_, v)| v.as_str())
            .unwrap();
        let raw = BASE64_STD.decode(medusa).unwrap();
        assert!(raw.len() > 260);
        // 校验版本前缀 XOR 恢复
        let v0 = u32::from_le_bytes(raw[0..4].try_into().unwrap()) ^ 1_700_000_002;
        assert_eq!(v0, 3);
        assert_eq!(&raw[22..24], &[0, 1]);
    }
}
