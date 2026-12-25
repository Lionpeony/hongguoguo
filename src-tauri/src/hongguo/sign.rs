//! 红果/番茄 App 签名核心（纯 Rust 实现，与 src/native/danmaku-sign.js 逐字节一致）。
//! 注意：保留参考实现中的 RC4 `box[i] = box[j]` 赋值等非标准行为，勿随意“修正”。

use aes::cipher::{block_padding::NoPadding, BlockEncryptMut, KeyIvInit};
use base64::engine::general_purpose::STANDARD as BASE64_STD;
use base64::Engine;
use md5::{Digest, Md5};

type Aes128CbcEnc = cbc::Encryptor<aes::Aes128>;

const ARGUS_KEY: [u8; 32] = [
    0xac, 0x1a, 0xda, 0xae, 0x95, 0xa7, 0xaf, 0x94,
    0xa5, 0x11, 0x4a, 0xb3, 0xb3, 0xa9, 0x7d, 0xd8,
    0x00, 0x50, 0xaa, 0x0a, 0x39, 0x31, 0x4c, 0x40,
    0x52, 0x8c, 0xae, 0xc9, 0x52, 0x56, 0xc2, 0x8c,
];

pub fn md5_bytes(data: &[u8]) -> [u8; 16] {
    let mut hasher = Md5::new();
    hasher.update(data);
    hasher.finalize().into()
}

pub fn md5_hex(data: &[u8]) -> String {
    hex_lower(&md5_bytes(data))
}

pub fn hex_lower(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

/// 国密 SM3（GB/T 32905-2016，纯 Rust，与 src/native/sm3.js 一致）。
pub fn sm3(source: &[u8]) -> [u8; 32] {
    let padded_len = ((source.len() + 9) + 63) / 64 * 64;
    let mut data = vec![0u8; padded_len];
    data[..source.len()].copy_from_slice(source);
    data[source.len()] = 0x80;
    let bit_len = (source.len() as u64).wrapping_mul(8);
    data[padded_len - 8..].copy_from_slice(&bit_len.to_be_bytes());

    let mut state: [u32; 8] = [
        0x7380166f, 0x4914b2b9, 0x172442d7, 0xda8a0600,
        0xa96f30bc, 0x163138aa, 0xe38dee4d, 0xb0fb0e4e,
    ];
    let mut words = [0u32; 68];

    for chunk in data.chunks_exact(64) {
        for i in 0..16 {
            words[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..68 {
            let x = words[i - 16] ^ words[i - 9] ^ words[i - 3].rotate_left(15);
            words[i] = x
                ^ x.rotate_left(15)
                ^ x.rotate_left(23)
                ^ words[i - 13].rotate_left(7)
                ^ words[i - 6];
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = state;
        for i in 0..64 {
            let a12 = a.rotate_left(12);
            let tj = if i < 16 { 0x79cc4519u32 } else { 0x7a879d8au32 };
            let s1 = a12
                .wrapping_add(e)
                .wrapping_add(tj.rotate_left(i as u32))
                .rotate_left(7);
            let s2 = s1 ^ a12;
            let ff = if i < 16 {
                a ^ b ^ c
            } else {
                (a & b) | (a & c) | (b & c)
            };
            let gg = if i < 16 {
                e ^ f ^ g
            } else {
                (e & f) | ((!e) & g)
            };
            let t1 = ff
                .wrapping_add(d)
                .wrapping_add(s2)
                .wrapping_add(words[i] ^ words[i + 4]);
            let t2 = gg.wrapping_add(h).wrapping_add(s1).wrapping_add(words[i]);
            d = c;
            c = b.rotate_left(9);
            b = a;
            a = t1;
            h = g;
            g = f.rotate_left(19);
            f = e;
            e = t2 ^ t2.rotate_left(9) ^ t2.rotate_left(17);
        }
        state[0] ^= a;
        state[1] ^= b;
        state[2] ^= c;
        state[3] ^= d;
        state[4] ^= e;
        state[5] ^= f;
        state[6] ^= g;
        state[7] ^= h;
    }

    let mut out = [0u8; 32];
    for (i, &w) in state.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&w.to_be_bytes());
    }
    out
}

fn pad_pkcs7(data: &[u8]) -> Vec<u8> {
    let padding = 16 - (data.len() % 16);
    let mut out = Vec::with_capacity(data.len() + padding);
    out.extend_from_slice(data);
    out.resize(data.len() + padding, padding as u8);
    out
}

fn uvarint(mut value: u64, out: &mut Vec<u8>) {
    loop {
        let byte = (value & 0x7f) as u8;
        value >>= 7;
        if value != 0 {
            out.push(byte | 0x80);
        } else {
            out.push(byte);
            break;
        }
    }
}

fn reverse8(mut v: u8) -> u8 {
    v = ((v & 0xf0) >> 4) | ((v & 0x0f) << 4);
    v = ((v & 0xcc) >> 2) | ((v & 0x33) << 2);
    v = ((v & 0xaa) >> 1) | ((v & 0x55) << 1);
    v
}

fn quote_plus(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for &b in value.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'_' | b'.' | b'-' | b'~' => {
                out.push(b as char);
            }
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

pub fn build_query(stamp_ms: u64, device_id: &str, install_id: &str) -> String {
    let rticket = stamp_ms.to_string();
    let mut pairs: Vec<(&str, &str)> = vec![
        ("aid", "8662"),
        ("app_name", "novelread"),
        ("version_code", "73532"),
        ("version_name", "7.3.5.32"),
        ("manifest_version_code", "73532"),
        ("update_version_code", "73532"),
        ("channel", "update_64"),
        ("device_platform", "android"),
        ("os", "android"),
        ("ssmix", "a"),
        ("device_type", "25053RT47C"),
        ("device_brand", "Redmi"),
        ("language", "zh"),
        ("os_api", "36"),
        ("os_version", "16"),
        ("resolution", "1280*2772"),
        ("dpi", "520"),
        ("ac", "wifi"),
        ("device_id", device_id),
        ("iid", install_id),
        ("_rticket", &rticket),
    ];
    pairs.sort_by(|a, b| a.0.cmp(b.0));
    pairs
        .into_iter()
        .map(|(k, v)| format!("{}={}", quote_plus(k), quote_plus(v)))
        .collect::<Vec<_>>()
        .join("&")
}

pub fn comment_x_gorgon(raw_query: &str, stamp: u64, nonce: &[u8]) -> String {
    let head2 = ((nonce[0] % 7) + 1) << 5;
    let head3 = 0xe0 | (nonce[1] & 0x0f);

    let mut seed = [0u8; 20];
    let digest = md5_bytes(raw_query.as_bytes());
    seed[0..4].copy_from_slice(&digest[0..4]);
    seed[12..16].copy_from_slice(&[0, 1, 7, 4]);
    seed[16..20].copy_from_slice(&(stamp as u32).to_be_bytes());

    let key: [u8; 8] = [0x4a, 0x00, 0x16, head3, 0x47, 0x6c, 0x00, head2];
    let mut sbox = [0u8; 256];
    for i in 0..256 {
        sbox[i] = i as u8;
    }
    let mut j: usize = 0;
    for i in 0..256 {
        j = (j + sbox[i] as usize + key[i & 7] as usize) & 0xff;
        sbox[i] = sbox[j];
    }

    j = 0;
    for offset in 0..20 {
        let i = (offset + 1) & 0xff;
        j = (j + sbox[i] as usize) & 0xff;
        sbox[i] = sbox[j];
        let k = sbox[(sbox[i].wrapping_add(sbox[j])) as usize];
        seed[offset] ^= k;
    }

    let orig = seed;
    let mut transformed = [0u8; 20];
    for i in 0..20 {
        // 注意：原 JS 为原地改写 seed[i]，所以必须复现原地读写的顺序！
        let _ = orig;
        let v = seed[i].rotate_left(4) ^ seed[(i + 1) % 20];
        seed[i] = reverse8(v) ^ 0xeb;
        transformed[i] = seed[i];
    }

    let mut out = Vec::with_capacity(26);
    out.extend_from_slice(&[0x84, 0x04, head2, head3, 0x00, 0x00]);
    out.extend_from_slice(&transformed);
    hex_lower(&out)
}

pub fn comment_ladon(aid: &str, timestamp: u64, prefix: &[u8]) -> String {
    let mut input = Vec::with_capacity(prefix.len() + aid.len());
    input.extend_from_slice(prefix);
    input.extend_from_slice(aid.as_bytes());
    let hex_digest = md5_hex(&input);
    let d = hex_digest.as_bytes();

    let read_u64 = |bytes: &[u8], off: usize| {
        let mut chunk = [0u8; 8];
        chunk.copy_from_slice(&bytes[off..off + 8]);
        u64::from_le_bytes(chunk)
    };
    let mut left = read_u64(d, 0);
    let mut right = read_u64(d, 8);
    let mut queue = std::collections::VecDeque::from([read_u64(d, 16), read_u64(d, 24)]);

    let mut keys = Vec::with_capacity(34);
    for i in 0..34u64 {
        keys.push(left);
        let mixed = right.rotate_right(8).wrapping_add(left) ^ i;
        queue.push_back(mixed);
        left = mixed ^ left.rotate_left(3);
        right = queue.pop_front().unwrap_or(0);
    }

    let plain = format!("{}-1611921764-3019", timestamp);
    let mut data = pad_pkcs7(plain.as_bytes());
    for block in data.chunks_exact_mut(16) {
        let mut bl = read_u64(block, 0);
        let mut br = read_u64(block, 8);
        for &key in &keys {
            br = key ^ bl.wrapping_add(br.rotate_right(8));
            bl = br ^ bl.rotate_left(3);
        }
        block[0..8].copy_from_slice(&bl.to_le_bytes());
        block[8..16].copy_from_slice(&br.to_le_bytes());
    }

    let mut out = Vec::with_capacity(prefix.len() + data.len());
    out.extend_from_slice(prefix);
    out.extend_from_slice(&data);
    BASE64_STD.encode(out)
}

pub fn comment_argus(raw_query: &str, timestamp: u64, nonce: &[u8]) -> String {
    let mut parts = Vec::new();
    let varint = |field: u64, value: u64, buf: &mut Vec<u8>| {
        uvarint(field * 8, buf);
        uvarint(value, buf);
    };
    let bytes_field = |field: u64, value: &[u8], buf: &mut Vec<u8>| {
        uvarint(field * 8 + 2, buf);
        uvarint(value.len() as u64, buf);
        buf.extend_from_slice(value);
    };

    varint(1, 0x20200929u64 * 2, &mut parts);
    varint(2, 2, &mut parts);
    let f3 = u32::from_le_bytes([nonce[6], nonce[7], nonce[8], nonce[9]]) as u64;
    varint(3, f3, &mut parts);
    bytes_field(4, b"3019", &mut parts);
    bytes_field(6, b"1611921764", &mut parts);
    bytes_field(7, b"6.8.1.32", &mut parts);
    bytes_field(8, b"v04.07.01-ml-android", &mut parts);
    varint(9, 135135744, &mut parts);
    bytes_field(10, &[0u8; 8], &mut parts);
    varint(12, timestamp.wrapping_mul(2), &mut parts);

    let body_hash = sm3(&[0u8; 16]);
    let query_hash = sm3(raw_query.as_bytes());
    bytes_field(13, &body_hash[0..6], &mut parts);
    bytes_field(14, &query_hash[0..6], &mut parts);

    let mut nested = vec![0x08u8, 2u8.wrapping_add((nonce[10] % 49).wrapping_mul(2))];
    for field in [2u64, 3, 4] {
        uvarint(field * 8, &mut nested);
        uvarint(1388734, &mut nested);
    }
    bytes_field(15, &nested, &mut parts);
    bytes_field(20, b"none", &mut parts);
    varint(21, 738, &mut parts);

    let mut data = pad_pkcs7(&parts);

    let mut derived_in = Vec::with_capacity(68);
    derived_in.extend_from_slice(&ARGUS_KEY);
    derived_in.extend_from_slice(&[0x3c, 0xcc, 0x56, 0x7b]);
    derived_in.extend_from_slice(&ARGUS_KEY);
    let derived = sm3(&derived_in);

    let mut rounds = [0u64; 72];
    for i in 0..4 {
        let mut chunk = [0u8; 8];
        chunk.copy_from_slice(&derived[i * 8..i * 8 + 8]);
        rounds[i] = u64::from_le_bytes(chunk);
    }
    for i in 4..72 {
        let mut mixed = rounds[i - 1].rotate_right(3) ^ rounds[i - 3];
        mixed ^= mixed.rotate_right(1);
        let bit = (0x3dc94c3a046d678bu64 >> ((i - 4) % 62)) & 1;
        rounds[i] = (!rounds[i - 4]) ^ mixed ^ bit ^ 3;
    }

    for block in data.chunks_exact_mut(16) {
        let mut lb = [0u8; 8];
        let mut rb = [0u8; 8];
        lb.copy_from_slice(&block[0..8]);
        rb.copy_from_slice(&block[8..16]);
        let mut left = u64::from_le_bytes(lb);
        let mut right = u64::from_le_bytes(rb);
        for &round in &rounds {
            let next = left ^ (right.rotate_left(1) & right.rotate_left(8)) ^ right.rotate_left(2) ^ round;
            left = right;
            right = next;
        }
        block[0..8].copy_from_slice(&left.to_le_bytes());
        block[8..16].copy_from_slice(&right.to_le_bytes());
    }

    let xor_mask: [u8; 8] = [0xd0, 0x4f, 0xfd, 0xff, 0xd0, 0x4f, 0xfd, 0xff];
    for (i, byte) in data.iter_mut().enumerate() {
        *byte ^= xor_mask[i % 8];
    }

    let mut reversed = Vec::with_capacity(8 + data.len());
    reversed.extend_from_slice(&xor_mask);
    reversed.extend_from_slice(&data);
    reversed.reverse();

    let mut raw_container = Vec::with_capacity(9 + reversed.len() + 2);
    raw_container.extend_from_slice(&[0xa6, 0xe7, 0x83, 0xee, 0x70, 0x01, 0x10, 0x09, 0x18]);
    raw_container.extend_from_slice(&reversed);
    raw_container.extend_from_slice(&[0x56, 0x7b]);
    let mut container = pad_pkcs7(&raw_container);

    let aes_key = md5_bytes(&ARGUS_KEY[0..16]);
    let aes_iv = md5_bytes(&ARGUS_KEY[16..32]);
    let len = container.len();
    let encrypted = Aes128CbcEnc::new(&aes_key.into(), &aes_iv.into())
        .encrypt_padded_mut::<NoPadding>(&mut container, len)
        .expect("container already padded to 16-byte multiple");

    let mut out = Vec::with_capacity(2 + encrypted.len());
    out.extend_from_slice(&[0x3c, 0xcc]);
    out.extend_from_slice(encrypted);
    BASE64_STD.encode(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn hex_decode(s: &str) -> Vec<u8> {
        (0..s.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
            .collect()
    }

    #[test]
    fn matches_golden_vectors_byte_for_byte() {
        let raw = include_str!("../../../scripts/fixtures/danmaku-sign-vectors.json");
        let fixture: Value = serde_json::from_str(raw).unwrap();
        let vectors = fixture["vectors"].as_array().unwrap();
        assert!(vectors.len() >= 3);
        for v in vectors {
            let stamp_ms = v["stamp_ms"].as_u64().unwrap();
            let stamp = v["stamp"].as_u64().unwrap();
            let device_id = v["device_id"].as_str().unwrap();
            let install_id = v["install_id"].as_str().unwrap();
            let aid = v["aid"].as_str().unwrap();
            let nonce = hex_decode(v["nonce_hex"].as_str().unwrap());

            let q = build_query(stamp_ms, device_id, install_id);
            assert_eq!(q, v["raw_query"].as_str().unwrap(), "raw_query mismatch");

            let g = comment_x_gorgon(&q, stamp, &nonce);
            assert_eq!(g, v["x_gorgon"].as_str().unwrap(), "X-Gorgon mismatch");

            let l = comment_ladon(aid, stamp, &nonce[2..6]);
            assert_eq!(l, v["x_ladon"].as_str().unwrap(), "X-Ladon mismatch");

            let a = comment_argus(&q, stamp, &nonce);
            assert_eq!(a, v["x_argus"].as_str().unwrap(), "X-Argus mismatch");
        }
    }
}
