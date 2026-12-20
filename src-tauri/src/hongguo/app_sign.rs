//! 红果 App 端请求签名原语（纯 Rust 移植自 src/native/app-source.js）。
//! 当前已完整实现：get_iv / sum_md5 / branch_of / x_gorgon_8404 / helios / build_medusa 所需基础块。
#![allow(dead_code)]

use base64::{engine::general_purpose::STANDARD as BASE64_STD, Engine as _};

use super::sign::{hex_lower, md5_bytes, sm3};

#[inline]
fn reverse_bits(value: u8) -> u8 {
    value.reverse_bits()
}

pub fn get_iv(iv: u32, data: &[u8]) -> u32 {
    let mut value = iv;
    for (i, &b) in data.iter().enumerate() {
        if (i & 1) == 0 {
            value = (value >> 4) ^ value ^ (value << 6) ^ (b as u32);
        } else {
            value = !((value >> 7) ^ value ^ ((b as u32) | (value << 12)));
        }
    }
    value
}

pub fn sum_md5(data: &[u8]) -> u32 {
    let mut check: u32 = 0x2022_0420;
    for i in 0..12 {
        let temp = if (i & 1) == 0 {
            (check >> 3) ^ check
        } else {
            (check >> 5) ^ check
        };
        let b = data.get(i).copied().unwrap_or(0) as u32;
        check = if (i & 1) == 0 {
            b ^ (check << 7)
        } else {
            !(b | (check << 11))
        };
        check ^= temp;
    }
    (check | 4) ^ 0x0100_0000
}

pub fn branch_of(query: &str, body: Option<&[u8]>, khronos: u32) -> u32 {
    let body_md5 = match body {
        Some(b) => md5_bytes(b),
        None => [0u8; 16],
    };
    let q = sm3(query.as_bytes());
    let iv = get_iv(get_iv(get_iv(0x2023_0928, &q), &body_md5), &khronos.to_le_bytes());
    let low = iv & 15;
    low - (((low * 171) >> 9) * 3)
}

fn rc4_gorgon(data: &[u8], key: &[u8]) -> Vec<u8> {
    let mut s = [0u8; 256];
    for i in 0..256 {
        s[i] = i as u8;
    }
    let mut j: usize = 0;
    for i in 0..256 {
        j = (j + (s[i] as usize) + (key[i % key.len()] as usize)) & 255;
        s[i] = s[j];
    }
    let mut i: usize = 0;
    j = 0;
    let mut out = Vec::with_capacity(data.len());
    for &value in data {
        i = (i + 1) & 255;
        let x = s[i] as usize;
        j = (j + x) & 255;
        let y = s[j];
        s[i] = y;
        let idx = ((y as usize) + (y as usize)) & 255;
        out.push(value ^ s[idx]);
    }
    out
}

pub fn x_gorgon_8404(query: &str, body: Option<&[u8]>, timestamp: u32, random: u16) -> String {
    let mut input = [0u8; 20];
    input[0..4].copy_from_slice(&md5_bytes(query.as_bytes())[0..4]);
    if let Some(b) = body {
        input[4..8].copy_from_slice(&md5_bytes(b)[0..4]);
    }
    // [8..12] = 0
    input[12..16].copy_from_slice(&67_503_104u32.to_le_bytes());
    input[16..20].copy_from_slice(&timestamp.to_be_bytes());

    let key = [
        0x4a,
        0x40,
        0x16,
        ((random >> 8) & 0xff) as u8,
        0x47,
        0x6c,
        0x01,
        (random & 0xff) as u8,
    ];
    let mut out = rc4_gorgon(&input, &key);
    let len = out.len();
    let snapshot = out.clone();
    for i in 0..len {
        let mut value = snapshot[i];
        value = value.rotate_right(4);
        let next = if i + 1 < len { snapshot[i + 1] } else { snapshot[0] };
        out[i] = !(reverse_bits(next ^ value) ^ 20);
    }

    let mut final_bytes = Vec::with_capacity(6 + len);
    final_bytes.extend_from_slice(&[
        0x84,
        0x04,
        (random & 0xff) as u8,
        ((random >> 8) & 0xff) as u8,
        0x40,
        0x01,
    ]);
    final_bytes.extend_from_slice(&out);
    hex_lower(&final_bytes)
}

pub fn helios_with_random(khronos: u32, random: u32) -> String {
    let mut data = Vec::with_capacity(8);
    data.extend_from_slice(&random.to_le_bytes());
    data.extend_from_slice(b"8662");
    let digest = md5_bytes(&data);
    let ascii = hex_lower(&digest);
    let ab = ascii.as_bytes();

    let mut words = std::collections::VecDeque::with_capacity(4);
    for i in 0..4 {
        let chunk: [u8; 8] = ab[i * 8..i * 8 + 8].try_into().unwrap();
        words.push_back(u64::from_le_bytes(chunk));
    }
    let mut table = Vec::with_capacity(35);
    let mut b0 = words.pop_front().unwrap();
    let mut b8 = words.pop_front().unwrap();
    table.push(b0);
    for i in 0u64..34 {
        let mut x8 = b8.rotate_right(8).wrapping_add(b0);
        x8 ^= i;
        words.push_back(x8);
        x8 ^= b0.rotate_right(61);
        table.push(x8);
        b0 = x8;
        b8 = words.pop_front().unwrap();
    }

    let plain = format!("{}-1588093228-8662", khronos);
    let pbytes = plain.as_bytes();
    let pad_len = 16 - (pbytes.len() % 16);
    let mut padded = Vec::with_capacity(pbytes.len() + pad_len);
    padded.extend_from_slice(pbytes);
    padded.resize(pbytes.len() + pad_len, pad_len as u8);

    let mut out = Vec::with_capacity(4 + padded.len());
    out.extend_from_slice(&random.to_le_bytes());
    for chunk in padded.chunks_exact(16) {
        let mut a = u64::from_le_bytes(chunk[0..8].try_into().unwrap());
        let mut b = u64::from_le_bytes(chunk[8..16].try_into().unwrap());
        for &t in &table[..34] {
            b = t ^ a.wrapping_add(b.rotate_right(8));
            a = b ^ a.rotate_right(61);
        }
        out.extend_from_slice(&a.to_le_bytes());
        out.extend_from_slice(&b.to_le_bytes());
    }
    BASE64_STD.encode(&out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_branch_and_signatures_deterministically() {
        let q = "aid=8662&query=test&count=20";
        let b = branch_of(q, None, 1_700_000_000);
        assert!(b <= 2);

        let xg = x_gorgon_8404(q, None, 1_700_000_000, 0x1234);
        assert!(xg.starts_with("840434124001"));
        assert_eq!(xg.len(), 52);

        let hl = helios_with_random(1_700_000_000, 0xdead_beef);
        let decoded = BASE64_STD.decode(&hl).unwrap();
        assert_eq!(&decoded[0..4], &0xdead_beefu32.to_le_bytes());
        assert_eq!(decoded.len(), 4 + 32);
    }
}
