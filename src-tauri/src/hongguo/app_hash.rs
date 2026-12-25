//! 红果 App 端 Medusa `hashF13`（Branch 0 / 1 / 2）纯 Rust 实现。
//! 逐字节移植自 src/native/app-source.js。
#![allow(dead_code)]

use super::app_sign::{get_iv, sum_md5};

const BRANCH2_SV: [u32; 64] = [
    0xa7aefe20, 0x7149f1d6, 0x47e4ca07, 0xe9b58f67, 0x93b924de, 0xc614d0f5, 0x38afe0ef, 0xb2bbad73,
    0xe24444c3, 0x9d3aec9b, 0xdf7b37e4, 0xd8b16d40, 0xf8ac31b8, 0x76b9a90b, 0x31d833ee, 0x953fce64,
    0x353595a4, 0x4609c13b, 0x36925008, 0x8c6d0925, 0x5df5c177, 0x1cfbf52b, 0x8a4fa7f0, 0x114ca35e,
    0x8193f984, 0x7a7a8733, 0x316ab4d5, 0x3c20cfc9, 0xa6d84453, 0x3a18500c, 0x798ec47a, 0x97a76b28,
    0x66c4ff96, 0x51716443, 0x0dd2fc3b, 0xb5696da7, 0xbbeb3ac5, 0x5c53d204, 0xd32608ce, 0x7279b9ec,
    0xf4188ecf, 0xf7d793db, 0x332cc491, 0xab76ae15, 0x9bebe727, 0x18a01384, 0x5be9f8a7, 0x5f90a754,
    0x39b663c0, 0x36673c83, 0x7c92f514, 0x9d7d94d7, 0xe2e8d9aa, 0x5f7e9ea9, 0x7abd4551, 0x569e05da,
    0x40a25632, 0x3df5a9a5, 0xbab37d80, 0x454286dc, 0x3f5d4e78, 0x03d7b75d, 0xb1fe4af7, 0xa5ab26a3,
];

const BRANCH2_ORDERS: [u8; 320] = [
    0x0f, 0x07, 0x04, 0x00, 0x09, 0x08, 0x03, 0x0a, 0x06, 0x0b, 0x05, 0x0d, 0x0e, 0x01, 0x0c, 0x02,
    0x0f, 0x05, 0x08, 0x0c, 0x00, 0x09, 0x02, 0x01, 0x03, 0x07, 0x0e, 0x06, 0x0b, 0x0a, 0x0d, 0x04,
    0x06, 0x05, 0x00, 0x07, 0x0c, 0x00, 0x0a, 0x04, 0x08, 0x0f, 0x01, 0x0b, 0x0d, 0x09, 0x02, 0x0e,
    0x06, 0x0b, 0x02, 0x05, 0x04, 0x03, 0x08, 0x01, 0x01, 0x07, 0x0a, 0x00, 0x0d, 0x0c, 0x09, 0x0e,
    0x0d, 0x07, 0x0e, 0x0f, 0x0b, 0x02, 0x08, 0x03, 0x0c, 0x05, 0x09, 0x01, 0x00, 0x04, 0x06, 0x0a,
    0x0d, 0x09, 0x02, 0x06, 0x0f, 0x0b, 0x0a, 0x04, 0x08, 0x07, 0x00, 0x0c, 0x05, 0x03, 0x01, 0x0e,
    0x0c, 0x09, 0x0f, 0x07, 0x06, 0x0f, 0x03, 0x0e, 0x02, 0x0d, 0x04, 0x05, 0x01, 0x0b, 0x0a, 0x00,
    0x0c, 0x05, 0x0a, 0x09, 0x0e, 0x08, 0x02, 0x04, 0x04, 0x07, 0x03, 0x0f, 0x01, 0x06, 0x0b, 0x00,
    0x0b, 0x0f, 0x04, 0x08, 0x02, 0x0a, 0x07, 0x00, 0x09, 0x0d, 0x06, 0x01, 0x0e, 0x03, 0x05, 0x0c,
    0x0b, 0x06, 0x0a, 0x05, 0x08, 0x02, 0x0c, 0x03, 0x07, 0x0f, 0x0e, 0x09, 0x0d, 0x00, 0x01, 0x04,
    0x09, 0x06, 0x08, 0x0f, 0x05, 0x08, 0x00, 0x04, 0x0a, 0x0b, 0x03, 0x0d, 0x01, 0x02, 0x0c, 0x0e,
    0x09, 0x0d, 0x0c, 0x06, 0x04, 0x07, 0x0a, 0x03, 0x03, 0x0f, 0x00, 0x08, 0x01, 0x05, 0x02, 0x0e,
    0x01, 0x00, 0x0d, 0x0f, 0x09, 0x0a, 0x0b, 0x0e, 0x04, 0x02, 0x08, 0x07, 0x03, 0x06, 0x0c, 0x05,
    0x01, 0x08, 0x0a, 0x0c, 0x0f, 0x09, 0x05, 0x06, 0x0b, 0x00, 0x03, 0x04, 0x02, 0x0e, 0x07, 0x0d,
    0x04, 0x08, 0x0f, 0x00, 0x0c, 0x0f, 0x0e, 0x0d, 0x0a, 0x01, 0x06, 0x02, 0x07, 0x09, 0x05, 0x03,
    0x04, 0x02, 0x05, 0x08, 0x0d, 0x0b, 0x0a, 0x06, 0x06, 0x00, 0x0e, 0x0f, 0x07, 0x0c, 0x09, 0x03,
    0x0a, 0x08, 0x04, 0x0f, 0x00, 0x0b, 0x01, 0x06, 0x0d, 0x0c, 0x07, 0x09, 0x03, 0x0e, 0x05, 0x02,
    0x0a, 0x07, 0x0b, 0x05, 0x0f, 0x00, 0x02, 0x0e, 0x01, 0x08, 0x03, 0x0d, 0x0c, 0x06, 0x09, 0x04,
    0x0d, 0x07, 0x0f, 0x08, 0x05, 0x0f, 0x06, 0x04, 0x0b, 0x0a, 0x0e, 0x0c, 0x09, 0x00, 0x02, 0x03,
    0x0d, 0x0c, 0x02, 0x07, 0x04, 0x01, 0x0b, 0x0e, 0x0e, 0x08, 0x06, 0x0f, 0x09, 0x05, 0x00, 0x03,
];

const TT02: [u32; 64] = [
    0xebb64faf, 0x07aadcc2, 0xcf3187bf, 0xe01138ff, 0x6d0bfcff, 0x5a30a3be, 0xb41ad638, 0x34180eb8,
    0xf233eb6f, 0xb1a584cc, 0xccc30dc7, 0x47d1db51, 0xd55653de, 0x70a84fa1, 0x57473c12, 0xf76f0288,
    0x2c077f0a, 0xda0dcad0, 0xfbb86f6c, 0xfdc4cf00, 0x688a020d, 0xe676c6a6, 0x8cd6338b, 0x1a3c8d0e,
    0xcce8b06b, 0x6ad0ed0b, 0xa0522717, 0xdc71ac83, 0x2285db71, 0xd5b4dda6, 0x736f8650, 0x6560306c,
    0x617ce2a6, 0xe423417e, 0x0a40e143, 0x544e4032, 0x88dffb2a, 0x716c1ae0, 0x4c467a88, 0x05b23bb3,
    0xe1d0b866, 0xbaa3dcb8, 0xae3374d3, 0xc3381a50, 0x1702f75b, 0xfe6da368, 0xf0b4cf48, 0x4e0ffbb8,
    0x72aad10d, 0x26c53a3d, 0xf2bce0f6, 0xb4557581, 0x4a257fdd, 0x8c3182a2, 0xab0b3b86, 0x3d5dfb14,
    0x4f103634, 0xd37b52d7, 0x444eff16, 0xeb0a33d1, 0x6ca86f6e, 0x00284ba7, 0x08387cfa, 0x5fb37586,
];

fn md5_v3_step(kind: u8, a: u32, b: u32, c: u32, d: u32, m: u32, shift: u32, constant: u32) -> u32 {
    let f = match kind {
        0 => (b & c) | ((!b) & d),
        1 => (b & d) | (c & (!d)),
        2 => b ^ c ^ d,
        _ => c ^ (b | (!d)),
    };
    b.wrapping_add(a.wrapping_add(f).wrapping_add(m).wrapping_add(constant).rotate_left(shift))
}

fn md5_sum_v3(message: &[u8], count_v2: u32, orders: &[u8], count_v1: u32) -> Vec<u8> {
    let r1 = count_v1 & 31;
    let r2 = count_v2 & 31;
    let end_r = (count_v2.wrapping_add(6)) & 31;
    let mut sv = [0u32; 64];
    for i in 0..64 {
        sv[i] = BRANCH2_SV[i].rotate_right(r1);
    }
    let start = [
        0x79e0f2fbu32.rotate_right(r2),
        0xc8b52570u32.rotate_right(r2),
        0xebc2f8cdu32.rotate_right(r2),
        0x7c104d93u32.rotate_right(r2),
    ];
    let end = [
        0x19be4866u32.rotate_right(end_r),
        0xe85986b4u32.rotate_right(end_r),
        0xe19b326eu32.rotate_right(end_r),
        0x71d1d7d4u32.rotate_right(end_r),
    ];
    let mut m = [0u32; 16];
    for i in 0..16 {
        m[i] = u32::from_le_bytes([
            message[i * 4],
            message[i * 4 + 1],
            message[i * 4 + 2],
            message[i * 4 + 3],
        ]);
    }
    let (mut a, mut b, mut c, mut d) = (start[0], start[1], start[2], start[3]);
    let rounds: [(u8, [u32; 16], usize); 4] = [
        (0, [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22], 0),
        (1, [5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20], 16),
        (2, [4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23], 32),
        (3, [6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21], 48),
    ];
    for (kind, shifts, offset) in rounds {
        for i in 0..16 {
            let idx = orders[offset + i] as usize;
            let s = shifts[i];
            let k = sv[offset + i];
            match i & 3 {
                0 => a = md5_v3_step(kind, a, b, c, d, m[idx], s, k),
                1 => d = md5_v3_step(kind, d, a, b, c, m[idx], s, k),
                2 => c = md5_v3_step(kind, c, d, a, b, m[idx], s, k),
                _ => b = md5_v3_step(kind, b, c, d, a, m[idx], s, k),
            }
        }
    }
    let mut ret = Vec::with_capacity(20);
    ret.extend_from_slice(&(start[0].wrapping_add(a) ^ end[0]).to_le_bytes());
    ret.extend_from_slice(&(start[1].wrapping_add(b) ^ end[1]).to_le_bytes());
    ret.extend_from_slice(&(start[2].wrapping_add(c) ^ end[2]).to_le_bytes());
    ret.extend_from_slice(&(start[3].wrapping_add(d) ^ end[3]).to_le_bytes());
    let chk = sum_md5(&ret);
    ret.extend_from_slice(&chk.to_le_bytes());
    ret
}

fn branch2_f13(iv: u32, query_sm3: &[u8], body_md5: &[u8], ts_bytes: &[u8], khronos: u32) -> Vec<u8> {
    let v = (iv & 13) * 86;
    let iv_v0 = (((v >> 15) & 255) + ((v >> 8) & 255)) as usize;
    let n1 = [0x8980f29bu32, 0xeb549c7f, 0xb08726db, 0xd40cb5e6, 0xe8f559e4][iv_v0];
    let count_v1 = n1.wrapping_add(khronos).wrapping_add(1) & 255;
    let count_v2 = n1.wrapping_add(khronos);
    let shift = (count_v2.wrapping_add(5)) & 7;
    let seed = [0x84u16, 0x96, 0x77, 0x9d, 0xd4, 0x15, 0x0b, 0xf8];
    let mut input = Vec::with_capacity(64);
    input.extend_from_slice(query_sm3);
    input.extend_from_slice(body_md5);
    input.extend_from_slice(ts_bytes);
    for s in seed {
        input.push((((s | (s << 8)) >> shift) & 255) as u8);
    }
    input.extend_from_slice(&[0xa0, 0x01, 0x00, 0x00]);
    md5_sum_v3(&input, count_v2, &BRANCH2_ORDERS[iv_v0 << 6..(iv_v0 + 1) << 6], count_v1)
}

pub fn hash_f13(query_sm3: &[u8], body_md5: &[u8], ts_bytes: &[u8], khronos: u32) -> Vec<u8> {
    let iv = get_iv(get_iv(get_iv(0x2023_0928, query_sm3), body_md5), ts_bytes);
    let low = iv & 15;
    let iv_v0 = ((low * 171) >> 9) as usize;
    let branch = low - (iv_v0 as u32) * 3;
    if branch == 2 {
        return branch2_f13(iv, query_sm3, body_md5, ts_bytes, khronos);
    }
    if branch != 0 {
        let mut combined = Vec::with_capacity(query_sm3.len() + body_md5.len());
        combined.extend_from_slice(query_sm3);
        combined.extend_from_slice(body_md5);
        let chk = sum_md5(&combined);
        let mut out = Vec::with_capacity(36);
        out.extend_from_slice(&query_sm3[..16]);
        out.extend_from_slice(body_md5);
        out.extend_from_slice(&chk.to_le_bytes());
        return out;
    }

    let iv_v1_list = [0xc4a78580u32, 0xb3c0fd39, 0xc58c5686, 0xc9aa3ba7, 0xf5a7adf2, 0x963c2ed1];
    let iv_v1 = iv_v1_list[iv_v0];
    let count_v1 = iv_v1.wrapping_add(khronos).wrapping_add(1) & 255;
    let count_v2 = iv_v1.wrapping_add(khronos);
    let mut tt = [0u32; 64];
    for i in 0..64 {
        tt[i] = TT02[i].rotate_right(count_v1 & 31);
    }
    let n0 = (count_v2.wrapping_add(2)) & 7;
    let seed = [0xfau16, 0x45, 0x61, 0xd7];
    let mut data = Vec::with_capacity(64);
    data.extend_from_slice(query_sm3);
    data.extend_from_slice(body_md5);
    data.extend_from_slice(ts_bytes);
    for s in seed {
        data.push((((s | (s << 8)) >> n0) & 255) as u8);
    }
    data.extend_from_slice(&[0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0xa0]);

    let mut di = Vec::with_capacity(128);
    for chunk in data.chunks_exact(4) {
        di.push(u32::from_be_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
    }
    let mut di0 = di[0];
    for i in 0..112 {
        let di1 = di[i + 1];
        let di14 = di[i + 14];
        let r1 = di1.rotate_left(14) ^ di1.rotate_left(25) ^ (di1 >> 3);
        let r2 = di14.rotate_left(13) ^ di14.rotate_left(15) ^ (di14 >> 10);
        di.push(di0.wrapping_add(di[i + 9]).wrapping_add(r1).wrapping_add(r2));
        di0 = di1;
    }

    let r2 = count_v2 & 31;
    let init = [
        0x7aba4fc8u32.rotate_right(r2),
        0x67166507u32.rotate_right(r2),
        0x6403fa00u32.rotate_right(r2),
        0x340f512fu32.rotate_right(r2),
        984_304_912u32.rotate_right(r2),
        3_005_047_866u32.rotate_right(r2),
        2_874_125_293u32.rotate_right(r2),
        2_152_413_264u32.rotate_right(r2),
    ];
    let chosen_table: [[usize; 11]; 6] = [
        [101, 5, 7, 6, 3, 2, 1, 0, 5, 4, 3],
        [96, 0, 6, 7, 5, 3, 2, 1, 5, 4, 4],
        [96, 7, 6, 2, 1, 4, 0, 5, 4, 3, 5],
        [99, 3, 6, 2, 4, 5, 1, 0, 0, 7, 6],
        [96, 0, 5, 6, 7, 3, 1, 2, 5, 4, 4],
        [100, 2, 0, 3, 5, 4, 6, 7, 2, 1, 5],
    ];
    let ch = chosen_table[iv_v0];
    let mut d = init;
    for i in 0..ch[0] {
        let base = iv_v1.wrapping_add(i as u32) as usize;
        let n0v = di[base & 127];
        let n1 = ((d[ch[3]] ^ d[ch[4]]) & d[ch[1]]) ^ d[ch[3]];
        let n2 = d[ch[1]].rotate_left(26) ^ d[ch[1]].rotate_left(21) ^ d[ch[1]].rotate_left(7);
        let n4 = n0v.wrapping_add(n1).wrapping_add(n2).wrapping_add(tt[base & 63]).wrapping_add(d[ch[5]]);
        let n5 = d[ch[2]].rotate_left(30) ^ d[ch[2]].rotate_left(19) ^ d[ch[2]].rotate_left(10);
        let n6 = (d[ch[2]] & d[ch[6]]) | ((d[ch[2]] | d[ch[6]]) & d[ch[7]]);
        let n7 = n5.wrapping_add(n6);
        let old = d[ch[9]];
        d.rotate_right(1);
        d[ch[10]] = n7.wrapping_add(n4);
        d[ch[8]] = old.wrapping_add(n4);
    }

    let mut ret = [0u8; 32];
    for i in 0..8 {
        ret[i * 4..i * 4 + 4].copy_from_slice(&d[i].wrapping_add(init[i]).to_be_bytes());
    }
    let mut folded = [0u8; 16];
    for i in 0..16 {
        folded[i] = ret[i] ^ ret[i + 16];
    }
    let chk = sum_md5(&folded);
    let mut out = Vec::with_capacity(20);
    out.extend_from_slice(&folded);
    out.extend_from_slice(&chk.to_le_bytes());
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hongguo::sign::hex_lower;
    use sha2::{Digest, Sha256};

    #[test]
    fn matches_js_hash_f13_all_three_branches() {
        let q = Sha256::digest(b"test-query");
        let bm = [0u8; 16];

        // branch 1
        let h1 = hash_f13(&q, &bm, &1_700_000_000u32.to_le_bytes(), 1_700_000_000);
        assert_eq!(
            hex_lower(&h1),
            "748183a3d3d0c3d2bbef320ae4a3ba1600000000000000000000000000000000e5f4393d"
        );
        // branch 2
        let h2 = hash_f13(&q, &bm, &1_700_000_001u32.to_le_bytes(), 1_700_000_001);
        assert_eq!(hex_lower(&h2), "725da518e83ba37015f793f7601591c4c5a0bb63");
        // branch 0
        let h0 = hash_f13(&q, &bm, &1_700_000_002u32.to_le_bytes(), 1_700_000_002);
        assert_eq!(hex_lower(&h0), "83a838f0995042209eace6d23819b4e6b7d301f1");
    }
}
