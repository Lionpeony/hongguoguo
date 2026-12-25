//! 播放取址 551 Argus/Ladon 签名（与 src/native/playback-signature.js 逐字节一致）。
//! 协议常量来自上游开源实现，非账号凭据。

use std::collections::VecDeque;

use aes::cipher::{block_padding::NoPadding, BlockEncryptMut, KeyIvInit};
use base64::engine::general_purpose::STANDARD as BASE64_STD;
use base64::Engine;
use ring::rand::{SecureRandom, SystemRandom};

use super::sign::{md5_hex, sm3};

type Aes128CbcEnc = cbc::Encryptor<aes::Aes128>;

const LICENSE_ID: u64 = 1611921764;
const SIGN_KEY_HEX: &str = "fc78e0a9657a0c748ce51559903ccf03510e51d3cff232d71343e88a321c5304";
const AES_KEY: [u8; 16] = [
    0xd3, 0x1e, 0x37, 0x18, 0x28, 0x8a, 0x10, 0x27, 0xba, 0xab, 0x59, 0xf1, 0x46, 0xa0, 0x9a,
    0x9c,
];
const AES_IV: [u8; 16] = [
    0xea, 0x18, 0x0a, 0x03, 0x36, 0xed, 0x35, 0x2f, 0xcd, 0x24, 0xe4, 0xd5, 0x00, 0x18, 0xae,
    0x54,
];
const MAGIC8: [u8; 8] = [0xf2, 0xf7, 0xfc, 0xff, 0xf2, 0xf7, 0xfc, 0xff];
const TAIL9: [u8; 9] = [0xea, 0xfb, 0x2c, 0xfe, 0x85, 0x68, 0x51, 0x91, 0x54];

fn hex_decode(text: &str) -> Option<Vec<u8>> {
    if text.len() % 2 != 0 || !text.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).ok())
        .collect()
}

fn rol64(value: u64, bits: u32) -> u64 {
    value.rotate_left(bits)
}

fn ror64(value: u64, bits: u32) -> u64 {
    value.rotate_right(bits)
}

/// JS `varint()`：先 BigInt.asUintN(32) 截断，再 7-bit 变长编码。
fn varint(value: i64) -> Vec<u8> {
    let mut n = (value as u64 as u32) as u64;
    let mut out = Vec::new();
    while n >= 128 {
        out.push((n & 127) as u8 | 128);
        n >>= 7;
    }
    out.push(n as u8);
    out
}

#[derive(Default)]
struct ProtoBuf {
    parts: Vec<u8>,
}

impl ProtoBuf {
    fn put_varint(mut self, tag: u64, value: i64) -> Self {
        self.parts.extend(varint((tag << 3) as i64));
        self.parts.extend(varint(value));
        self
    }

    fn put_bytes(mut self, tag: u64, bytes: &[u8]) -> Self {
        self.parts.extend(varint(((tag << 3) | 2) as i64));
        self.parts.extend(varint(bytes.len() as i64));
        self.parts.extend_from_slice(bytes);
        self
    }

    fn put_utf8(self, tag: u64, value: &str) -> Self {
        self.put_bytes(tag, value.as_bytes())
    }

    fn to_buf(self) -> Vec<u8> {
        self.parts
    }
}

fn simon_key_expansion(key: [u64; 4]) -> Vec<u64> {
    let mut expanded = key.to_vec();
    for i in 4..72usize {
        let mut tmp = ror64(expanded[i - 1], 3) ^ expanded[i - 3];
        tmp ^= ror64(tmp, 1);
        let bit = (0x3dc94c3a046d678bu64 >> ((i - 4) % 62)) & 1;
        expanded.push(!expanded[i - 4] ^ tmp ^ bit ^ 3);
    }
    expanded
}

fn simon_encrypt(left: u64, right: u64, key: [u64; 4]) -> (u64, u64) {
    let mut x = left;
    let mut y = right;
    for round_key in simon_key_expansion(key) {
        let previous = y;
        y = x ^ (rol64(y, 1) & rol64(y, 8)) ^ rol64(y, 2) ^ round_key;
        x = previous;
    }
    (x, y)
}

fn sign_key_words() -> [u64; 4] {
    let bytes = hex_decode(SIGN_KEY_HEX).expect("SIGN_KEY_HEX 为合法 hex");
    let mut words = [0u64; 4];
    for (i, word) in words.iter_mut().enumerate() {
        let mut chunk = [0u8; 8];
        chunk.copy_from_slice(&bytes[i * 8..i * 8 + 8]);
        *word = u64::from_le_bytes(chunk);
    }
    words
}

/// pad 字节值等于 pad 长度；长度整除 16 时追加 16 个 0x10。
fn pad16(data: &[u8]) -> Vec<u8> {
    let pad = 16 - data.len() % 16;
    let mut out = Vec::with_capacity(data.len() + pad);
    out.extend_from_slice(data);
    out.resize(data.len() + pad, pad as u8);
    out
}

fn percent_decode(raw: &str) -> Option<String> {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return None;
            }
            let hi = (bytes[i + 1] as char).to_digit(16)?;
            let lo = (bytes[i + 2] as char).to_digit(16)?;
            out.push((hi * 16 + lo) as u8);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn decode_query_piece(value: &str) -> String {
    percent_decode(&value.replace('+', " ")).unwrap_or_else(|| value.to_string())
}

fn query_param(query: &str, name: &str) -> Option<String> {
    for part in query.split('&') {
        let (key, value) = match part.find('=') {
            Some(at) => (&part[..at], &part[at + 1..]),
            None => (part, ""),
        };
        if decode_query_piece(key) == name {
            return Some(decode_query_piece(value));
        }
    }
    None
}

fn body_hash(stub_hex: &str) -> [u8; 6] {
    let digest = if stub_hex.is_empty() {
        sm3(&[0u8; 16])
    } else {
        let bytes = hex_decode(stub_hex).unwrap_or_default();
        sm3(&bytes)
    };
    let mut out = [0u8; 6];
    out.copy_from_slice(&digest[..6]);
    out
}

fn query_hash(query: &str) -> [u8; 6] {
    let digest = if query.is_empty() {
        sm3(&[0u8; 16])
    } else {
        sm3(query.as_bytes())
    };
    let mut out = [0u8; 6];
    out.copy_from_slice(&digest[..6]);
    out
}

/// 551 Argus（`x-argus`），对应 JS `Argus.sign`。
pub fn argus_sign(
    query: &str,
    stub_hex: &str,
    ts: u64,
    aid: i64,
    license_id: u64,
    device_id: &str,
    install_id: &str,
    rand_field: i64,
) -> String {
    let aid_text = if aid == 0 { 1967 } else { aid }.to_string();
    let license_text = if license_id == 0 { LICENSE_ID } else { license_id }.to_string();
    let version_name = query_param(query, "version_name").unwrap_or_default();
    let bean = ProtoBuf::default()
        .put_varint(1, 1077940818)
        .put_varint(2, 2)
        .put_varint(3, rand_field)
        .put_utf8(4, &aid_text)
        .put_utf8(5, device_id)
        .put_utf8(6, &license_text)
        .put_utf8(7, &version_name)
        .put_utf8(8, "v04.04.05-ov-android")
        .put_varint(9, 134744640)
        .put_bytes(10, &[0u8; 8])
        .put_varint(11, 0)
        .put_varint(12, ts.wrapping_mul(2) as i64)
        .put_bytes(13, &body_hash(stub_hex))
        .put_bytes(14, &query_hash(query))
        .put_bytes(
            15,
            &ProtoBuf::default()
                .put_varint(1, 1)
                .put_varint(2, 1)
                .put_varint(3, 1)
                .put_varint(7, 0xc792eccc)
                .to_buf(),
        )
        .put_utf8(16, install_id)
        .put_utf8(20, "none")
        .put_varint(21, 738)
        .put_bytes(
            23,
            &ProtoBuf::default()
                .put_utf8(1, "NX551J")
                .put_varint(2, 8196)
                .put_varint(4, 0x80e0d800)
                .to_buf(),
        )
        .put_varint(25, 2)
        .to_buf();

    let protobuf = pad16(&bean);
    let key = sign_key_words();
    let mut blocks = Vec::with_capacity(protobuf.len());
    for chunk in protobuf.chunks_exact(16) {
        let mut lb = [0u8; 8];
        let mut rb = [0u8; 8];
        lb.copy_from_slice(&chunk[..8]);
        rb.copy_from_slice(&chunk[8..]);
        let left = u64::from_le_bytes(lb);
        let right = u64::from_le_bytes(rb);
        let (x, y) = simon_encrypt(left, right, key);
        blocks.extend_from_slice(&x.to_le_bytes());
        blocks.extend_from_slice(&y.to_le_bytes());
    }

    let mut framed = Vec::with_capacity(8 + blocks.len() + 9);
    framed.extend_from_slice(&MAGIC8);
    framed.extend_from_slice(&blocks);
    framed.extend_from_slice(&TAIL9);
    for i in 8..framed.len() {
        framed[i] ^= MAGIC8[i % 8];
    }
    framed.reverse();
    framed.extend_from_slice(b"ao");
    let mut padded = pad16(&framed);

    let len = padded.len();
    let encrypted = Aes128CbcEnc::new(&AES_KEY.into(), &AES_IV.into())
        .encrypt_padded_mut::<NoPadding>(&mut padded, len)
        .expect("padded 已按 16 字节对齐");
    let mut out = Vec::with_capacity(2 + encrypted.len());
    out.extend_from_slice(&[0xf2, 0x81]);
    out.extend_from_slice(encrypted);
    BASE64_STD.encode(out)
}

/// 551 Ladon（`x-ladon`），对应 JS `Ladon.encrypt`。
pub fn ladon_encrypt(ts: u64, license_id: u64, aid: i64, random4: [u8; 4]) -> String {
    let aid_text = aid.to_string();
    let mut digest_input = Vec::with_capacity(4 + aid_text.len());
    digest_input.extend_from_slice(&random4);
    digest_input.extend_from_slice(aid_text.as_bytes());
    let digest = md5_hex(&digest_input);
    let ascii = digest.as_bytes();
    let word = |i: usize| {
        let mut chunk = [0u8; 8];
        chunk.copy_from_slice(&ascii[i * 8..i * 8 + 8]);
        u64::from_le_bytes(chunk)
    };
    let words = [word(0), word(1), word(2), word(3)];

    let mut table = vec![words[0]];
    let mut queue: VecDeque<u64> = VecDeque::from([words[2], words[3]]);
    let mut b0 = words[0];
    let mut b8 = words[1];
    for i in 0..34u64 {
        let mut x8 = ror64(b8, 8).wrapping_add(b0) ^ i;
        queue.push_back(x8);
        x8 ^= rol64(b0, 3);
        table.push(x8);
        b0 = x8;
        b8 = queue.pop_front().unwrap_or(0);
    }

    let input_text = format!("{}-{}-{}", ts, license_id, aid_text);
    let input = pad16(input_text.as_bytes());
    let mut out = vec![0u8; input.len()];
    for (chunk_index, chunk) in input.chunks_exact(16).enumerate() {
        let mut ca = [0u8; 8];
        let mut cb = [0u8; 8];
        ca.copy_from_slice(&chunk[..8]);
        cb.copy_from_slice(&chunk[8..]);
        let mut a = u64::from_le_bytes(ca);
        let mut b = u64::from_le_bytes(cb);
        for &rk in &table[..34] {
            b = rk ^ a.wrapping_add(ror64(b, 8));
            a = b ^ rol64(a, 3);
        }
        let at = chunk_index * 16;
        out[at..at + 8].copy_from_slice(&a.to_le_bytes());
        out[at + 8..at + 16].copy_from_slice(&b.to_le_bytes());
    }
    let mut joined = Vec::with_capacity(4 + out.len());
    joined.extend_from_slice(&random4);
    joined.extend_from_slice(&out);
    BASE64_STD.encode(joined)
}

fn random4() -> Result<[u8; 4], String> {
    let mut bytes = [0u8; 4];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| "随机数生成失败".to_string())?;
    Ok(bytes)
}

fn parse_aid(raw: Option<&str>) -> i64 {
    let Some(text) = raw else { return 1967 };
    let digits = text.strip_prefix(['+', '-']).unwrap_or(text);
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return 1967;
    }
    text.parse::<i64>().unwrap_or(1967)
}

/// 生成 legacy 播放路由签名头（`x-ss-req-ticket`/`x-khronos`/`x-ladon`/`x-argus`，有 body 时加 `x-ss-stub`）。
pub fn sign_player(
    query: &str,
    body: Option<&[u8]>,
    ts: u64,
    rand_field: Option<i64>,
    ladon_random: Option<[u8; 4]>,
) -> Result<Vec<(&'static str, String)>, String> {
    let aid = parse_aid(query_param(query, "aid").as_deref());
    let stub = match body {
        Some(bytes) if !bytes.is_empty() => md5_hex(bytes),
        _ => String::new(),
    };
    let rand_field = match rand_field {
        Some(v) => v,
        None => {
            let bytes = random4()?;
            i32::from_le_bytes(bytes) as i64
        }
    };
    let ladon_random = match ladon_random {
        Some(v) => v,
        None => random4()?,
    };
    let device_id = query_param(query, "device_id").unwrap_or_default();
    let mut headers = vec![
        ("x-ss-req-ticket", ts.wrapping_mul(1000).to_string()),
        ("x-khronos", ts.to_string()),
        ("x-ladon", ladon_encrypt(ts, LICENSE_ID, aid, ladon_random)),
        (
            "x-argus",
            argus_sign(query, &stub, ts, aid, LICENSE_ID, &device_id, "", rand_field),
        ),
    ];
    if !stub.is_empty() {
        headers.push(("x-ss-stub", stub));
    }
    Ok(headers)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hongguo::sign::hex_lower;

    const GOLDEN: [(&str, u64, i64, &str); 4] = [
        (
            "aid=1967&device_id=dev_aaaaaaaa&iid=111",
            1700000000,
            659662259,
            "8oHyrVYEy1xDCDlx64ko40qC6JC9VYY/ZkjJzEl50iSFDw8Yfph1hupLxfKrA9GswSEz0Yi4goA7OQ4u+H8ECdOaQDL4GduQ3LULSq9Q4iSEGbS3L6G24GXChtnmPr6n46M2PLlKpXvF7uE0lhH4yD+X69FpdM41gQwx5Y5U3NdwXFaxlqYFszyp7dlUE6BEBWqwDsiAH8Jk9TGKr/jfHt4fVmMc9zRyNRdGeV0x6aP//x7aV+8Po8a/9KK3UNG5KEpmIgzRT6NUttkBP9gRNUh3",
        ),
        (
            "aid=1967&device_id=dev_bbbbbbbbbbbbbbbb&iid=222",
            1700000001,
            1315257197,
            "8oGWgilKQHD4eCdd0VB0vBSbTAkv/3xWE2YWJkxic35CgXkxrUlMTz05HJAak5b5Xx9yxohnoAAcEX//MI9t7XBBtnPwOTaJzkJgBLaYOOotfI7YuqhsEbE5BB363bhKz/Qw/+MI5gH6pgdAXfsRj68u7Qwu3gqCY1NYstqNZFFVrph7dWtXDBYM1aoVEyfkYD2haoaOr9D/gl1zdzAAzbW7we6lr9/zFApbuNsbr2dagdUrQc51QNN0HBOtIkpVBVunDwXM8qR271Ei+Pa4EgKy",
        ),
        (
            "aid=1967&device_id=X&iid=333",
            1234567890,
            554000487,
            "8oEOCRTb0LQf+M+MsliYu4M9kBzAlzXvFgL/Ub198hyoBGxYfNXLAENmH+K/10JQ+Rbhm2zRxNtNv5wVd885xcb6C6F10zp/9jVeGHGz8plz8W3UXHHNrFKjJptjQElGDbyaVLSKt56+HfwO7ENYMfjVv/5PNi1upVciiHqyOPDDAtwi/fZkwBoU1kC7RolMOuedn4lCg/s0CjnNvxFT0QpF/K0yoW3Zpu30tkadIET7WbZ3+7KT3c1yAA6RKWI4mmw=",
        ),
        (
            "aid=1967&device_id=test_device_id&iid=456&version_name=6.5.1.32",
            1700000000,
            420072733,
            "8oHu8LnZm0OtJJIaSr1427D+yeH70h5aZTVjoSW7MfFi/hk1LhjTqsEEWYpwcHfK4/2SXuJxTtopRcPeHzVpeFpUD4B4yxEG7REejpCZ1OqeAaLsw/lMebwUjUHrUjnAZCKq0QyimnwdiTiYIsH3GfiK/xlPcFcARqwX7RkI1qnnWUgiJVDEacSm8yhBat6MvDVOa7+U2MgcLu7Q26pFzX8VX5F+ryP76ETs1nRGLmlhHkwyiKb6CETstvGQnJgocgZBNNvlHD2/P+4LWjFMvhNK",
        ),
    ];

    #[test]
    fn protobuf_bean_and_uint32_varints_match_golden() {
        let bean = ProtoBuf::default()
            .put_varint(1, 1077940818)
            .put_varint(2, 2)
            .put_varint(3, 305419896)
            .put_utf8(4, "1967")
            .put_utf8(5, "test_device_id")
            .put_utf8(6, "1611921764")
            .put_utf8(7, "")
            .put_utf8(8, "")
            .put_varint(9, 0)
            .put_bytes(10, b"")
            .put_bytes(11, b"")
            .put_varint(12, 3400000000)
            .put_bytes(13, &hex_decode("106e34a2b8c7").unwrap())
            .put_bytes(14, &hex_decode("ac5095fc674e").unwrap())
            .put_bytes(
                15,
                &ProtoBuf::default()
                    .put_varint(1, 1)
                    .put_varint(2, 1)
                    .put_varint(3, 1)
                    .put_varint(7, 0xc792eccc)
                    .to_buf(),
            )
            .put_utf8(16, "")
            .put_utf8(20, "none")
            .put_varint(21, 738)
            .put_bytes(
                23,
                &ProtoBuf::default()
                    .put_utf8(1, "NX551J")
                    .put_varint(2, 8196)
                    .put_varint(4, 0x80e0d800)
                    .to_buf(),
            )
            .put_varint(25, 2);
        assert_eq!(
            hex_lower(&bean.to_buf()),
            "08d2a4808204100218f8acd191012204313936372a0e746573745f6465766963655f6964320a313631313932313736343a004200480052005a006080c49fd50c6a06106e34a2b8c77206ac5095fc674e7a0c08011001180138ccd9cbbc0c820100a201046e6f6e65a801e205ba01110a064e583535314a1084402080b0838708c80102"
        );
        let varints = ProtoBuf::default().put_varint(1, -1).put_varint(2, 4294967301);
        assert_eq!(hex_lower(&varints.to_buf()), "08ffffffff0f1005");
    }

    #[test]
    fn simon_ciphertext_and_round_keys_match_golden() {
        let key = [
            1111111111111111111u64,
            2222222222222222222,
            3333333333333333333,
            4444444444444444444,
        ];
        let (x, y) = simon_encrypt(1234567890123456789, 9876543210987654321, key);
        assert_eq!((x, y), (6071150433487837324, 2027321285990159935));
        let expanded = simon_key_expansion(key);
        assert_eq!(
            &expanded[68..],
            &[
                13679004903447286117u64,
                6988159389011166349,
                12845848347567849394,
                14469362449063813004
            ]
        );
    }

    #[test]
    fn ladon_fixed_random_matches_golden() {
        assert_eq!(
            ladon_encrypt(1700000000, 1611921764, 1967, [1, 2, 3, 4]),
            "AQIDBKM7Y7bWnOIUXmTybD6/MpGbuge4sBwUJsyHVivhtMsH"
        );
    }

    #[test]
    fn argus_hash_vectors_match_golden() {
        assert_eq!(hex_lower(&body_hash("")), "106e34a2b8c7");
        assert_eq!(hex_lower(&query_hash("")), "106e34a2b8c7");
        assert_eq!(hex_lower(&query_hash("aid=1967&device_id=123")), "925b8d86b20f");
        assert_eq!(hex_lower(&body_hash("ac3ef48caa08fa3ed5e025da69edc645")), "5048b6e949d0");
    }

    #[test]
    fn argus_ciphertext_golden_vectors_and_uint32_nonce() {
        for (query, ts, rand_field, want) in GOLDEN {
            let device = query_param(query, "device_id").unwrap_or_default();
            assert_eq!(argus_sign(query, "", ts, 1967, 1611921764, &device, "", rand_field), want);
            assert_eq!(
                argus_sign(query, "", ts, 1967, 1611921764, &device, "", rand_field + 4294967296),
                want
            );
            let headers = sign_player(query, None, ts, Some(rand_field), Some([1, 2, 3, 4])).unwrap();
            let argus = headers.iter().find(|(k, _)| *k == "x-argus").unwrap();
            assert_eq!(argus.1, want);
        }
    }

    #[test]
    fn sign_player_binds_query_body_and_time() {
        let query = "aid=1967&device_id=test_device_id&iid=456&version_name=6.5.1.32";
        let get = |headers: &[(&str, String)], name: &str| {
            headers.iter().find(|(k, _)| *k == name).map(|(_, v)| v.clone())
        };
        let empty = sign_player(query, None, 1700000000, Some(420072733), Some([1, 2, 3, 4])).unwrap();
        let zero = sign_player(query, Some(&[]), 1700000000, Some(420072733), Some([1, 2, 3, 4])).unwrap();
        assert_eq!(empty, zero);
        assert_eq!(get(&empty, "x-argus").as_deref(), Some(GOLDEN[3].3));
        assert_eq!(get(&empty, "x-ladon").as_deref(), Some("AQIDBKM7Y7bWnOIUXmTybD6/MpGbuge4sBwUJsyHVivhtMsH"));
        assert_eq!(get(&empty, "x-khronos").as_deref(), Some("1700000000"));
        assert_eq!(get(&empty, "x-ss-req-ticket").as_deref(), Some("1700000000000"));
        assert_eq!(get(&empty, "x-ss-stub"), None);

        let body = br#"{"x":1}"#;
        let raw = sign_player(query, Some(body), 1700000000, Some(420072733), Some([1, 2, 3, 4])).unwrap();
        assert_eq!(get(&raw, "x-ss-stub").as_deref(), Some("ac3ef48caa08fa3ed5e025da69edc645"));
        assert_ne!(get(&raw, "x-argus"), get(&empty, "x-argus"));
        assert_eq!(get(&raw, "x-ladon"), get(&empty, "x-ladon"));
        let later = sign_player(query, None, 1700000001, Some(420072733), Some([1, 2, 3, 4])).unwrap();
        assert_ne!(get(&later, "x-argus"), get(&empty, "x-argus"));
        assert_ne!(get(&later, "x-ladon"), get(&empty, "x-ladon"));
    }
}
