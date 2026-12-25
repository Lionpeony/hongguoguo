//! 红果 App 视频密钥派生与加密片源 URL 解密（纯 Rust 实现，与 src/native/app-source.js 一致）。
#![allow(dead_code)]

use aes::cipher::{block_padding::NoPadding, BlockDecryptMut, KeyIvInit};
use base64::engine::general_purpose::STANDARD as BASE64_STD;
use base64::Engine;
use sha2::{Digest, Sha512};

type Aes128CbcDec = cbc::Decryptor<aes::Aes128>;

const SPADE_CONSTANTS: [u8; 64] = [
    0x4d, 0xd4, 0xc2, 0xe6, 0xb8, 0x31, 0x62, 0x09,
    0x0e, 0x52, 0xb3, 0xc7, 0xa6, 0x73, 0x3b, 0xa4,
    0x1c, 0xb2, 0x46, 0x2b, 0x82, 0x9a, 0xb5, 0x8a,
    0x19, 0x6b, 0x39, 0xdb, 0x57, 0x17, 0x75, 0x24,
    0xf4, 0x9b, 0xaf, 0x7f, 0x08, 0xe8, 0xd6, 0x8d,
    0x26, 0xa7, 0x2e, 0x37, 0xc1, 0xa9, 0x5a, 0x2f,
    0x1f, 0x05, 0xa5, 0x18, 0x92, 0xae, 0xf2, 0x94,
    0x97, 0x32, 0xb6, 0x2a, 0x38, 0xaa, 0xdd, 0x58,
];

fn decode_base64_url_lenient(input: &str) -> Result<Vec<u8>, String> {
    let mut s = input.trim().replace('-', "+").replace('_', "/");
    let rem = s.len() % 4;
    if rem != 0 {
        for _ in 0..(4 - rem) {
            s.push('=');
        }
    }
    BASE64_STD
        .decode(s.as_bytes())
        .map_err(|_| "INVALID_BASE64".to_string())
}

pub fn derive_content_key(spade_a: &str) -> Result<[u8; 16], String> {
    let raw = decode_base64_url_lenient(spade_a)?;
    if raw.len() < 3 {
        return Err("spade_a too short".to_string());
    }
    let delta = (raw[0] ^ raw[1] ^ raw[2]) as isize;
    let v8 = (raw.len() as isize) - delta + 47;
    if v8 < 0 {
        return Err("spade_a key length invalid".to_string());
    }
    let v8 = (v8 as usize).min(raw.len() - 1);
    if v8 < 33 {
        return Err("spade_a key length invalid".to_string());
    }

    let mut work = raw[1..1 + v8].to_vec();
    let mut a: u8 = 85;
    let mut b: u8 = 246;
    for (i, slot) in work.iter_mut().enumerate() {
        let old = *slot;
        let previous = if (i & 1) != 0 { a } else { b };
        if (i & 1) != 0 {
            a = old;
        } else {
            b = old;
        }
        let pop = i.count_ones() as i32;
        let val = -21 - pop + ((previous ^ old) as i32);
        *slot = (val & 0xff) as u8;
    }

    let hex_bytes = &work[1..33];
    let hex_str = std::str::from_utf8(hex_bytes).map_err(|_| "App 视频密钥格式无效".to_string())?;
    if !hex_str.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("App 视频密钥格式无效".to_string());
    }
    let mut out = [0u8; 16];
    for i in 0..16 {
        out[i] = u8::from_str_radix(&hex_str[i * 2..i * 2 + 2], 16)
            .map_err(|_| "App 视频密钥格式无效".to_string())?;
    }
    Ok(out)
}

pub fn decrypt_spade_url(encoded: &str, seed: &[u8]) -> Result<String, String> {
    let trimmed = encoded.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    let raw = decode_base64_url_lenient(trimmed)?;
    if raw.len() < 5 {
        return Err("spade URL ciphertext too short".to_string());
    }
    if raw[0] != 0xa8 || raw[2] != 0x01 || raw[3] != 0x00 {
        return Err("spade URL header format error".to_string());
    }
    let cipher_len = ((raw.len() - 4) / 16) * 16;
    if cipher_len == 0 {
        return Err("spade URL ciphertext has no complete block".to_string());
    }

    let h1 = Sha512::digest(seed);
    let mut h2_hasher = Sha512::new();
    h2_hasher.update(&h1);
    h2_hasher.update(SPADE_CONSTANTS);
    let h2 = h2_hasher.finalize();

    let mut key = [0u8; 16];
    key.copy_from_slice(&h2[0..16]);
    let mut iv = [0u8; 16];
    iv.copy_from_slice(&h2[16..32]);

    let mut buf = raw[4..4 + cipher_len].to_vec();
    let decrypted = Aes128CbcDec::new(&key.into(), &iv.into())
        .decrypt_padded_mut::<NoPadding>(&mut buf)
        .map_err(|_| "spade URL decrypt failed".to_string())?;

    let mut end = decrypted.len();
    if end > 0 {
        let pad = decrypted[end - 1] as usize;
        if (1..=16).contains(&pad) && pad <= end {
            end -= pad;
        }
    }
    while end > 0 && decrypted[end - 1] == 0 {
        end -= 1;
    }
    String::from_utf8(decrypted[..end].to_vec())
        .map_err(|_| "spade URL plaintext invalid utf8".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use aes::cipher::BlockEncryptMut;

    type Aes128CbcEnc = cbc::Encryptor<aes::Aes128>;

    #[test]
    fn decrypt_spade_url_roundtrip() {
        let seed = b"hongguo-test-seed-1234";
        let plain = b"https://v3.fqnovelvod.com/demo/video.mp4";
        let pad = 16 - (plain.len() % 16);
        let mut padded = plain.to_vec();
        padded.resize(plain.len() + pad, pad as u8);

        let h1 = Sha512::digest(seed);
        let mut h2_hasher = Sha512::new();
        h2_hasher.update(&h1);
        h2_hasher.update(SPADE_CONSTANTS);
        let h2 = h2_hasher.finalize();
        let key: [u8; 16] = h2[0..16].try_into().unwrap();
        let iv: [u8; 16] = h2[16..32].try_into().unwrap();
        let msg_len = padded.len();
        let enc = Aes128CbcEnc::new(&key.into(), &iv.into())
            .encrypt_padded_mut::<NoPadding>(&mut padded, msg_len)
            .unwrap();

        let mut payload = vec![0xa8, 0x00, 0x01, 0x00];
        payload.extend_from_slice(enc);
        let b64 = BASE64_STD.encode(payload);

        let out = decrypt_spade_url(&b64, seed).unwrap();
        assert_eq!(out, "https://v3.fqnovelvod.com/demo/video.mp4");
    }

    #[test]
    fn derive_content_key_rejects_short_input() {
        assert!(derive_content_key("AA==").is_err());
    }
}
