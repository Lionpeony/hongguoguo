//! 红果 App 端 Medusa 加密原语（AesV3 / xmxor / key_hash / Protobuf 编码）。
//! 逐字节移植自 src/native/app-source.js。
#![allow(dead_code)]

use base64::{engine::general_purpose::STANDARD as BASE64_STD, Engine as _};

use super::sign::sm3;

const SBOX_B64: &str = "+n0Ia5xZs0sEXznQOEqRmQBnpiCf9U2Ccybu3xhmgzOAAxn72f6uqqmwUsYL83klTni0NqxdGieeiNu9PGPsSRXBMB/cuFbUbM3KCUPINaPvHvSW0vwOcnuUhNHqRVpiAj/TEoE0K91+5ijypUYTATsh9mE3KSoN7Yyvv51cuyR2D3XkU4nhmI2xmmVwT1RMWKtub4sjxAcRDLrPoKSO2AU9FLLadMPX577Wf95IFj6FkKFVt3dCIsmGUC4X+WQxLJvxbRxEaOPpqJOXyzJX6+Vxaq3AzMfF/WAdoi1Hp+JRaV56zgpBtpWP97mH4DoGEIq1+FvV8LyS/3wvwugbQOwb2r26mJEMsiuDQTRn+wrYdrVGBVlhI3WQhyrjUBVMrLF5667llUcEaPCGPVGLD8qO5LlO8hKCvA7V9+8oJc9bXelqVQLhM76T5/WtnT45JKji+hdX0HoNCDDWuKON/QeaxB5uImSX0h2wv0VmP2zd2yeApxHcpsVS+MC2yFwAc2B7oBkTqsk1SEvTpM2fmfMQREBUfin0Bh+iq6EvPPavhWI2IX9e3yAas7Tm/3KEj2UmlFp36kN4x0rMLBRrxuh0U/zUHM4xcAMYjJY4MonxOl/X+alpt2M3WMI7w3HLnpIBigtNiJu7T21v4P6lSd5WFgntnMEt7oF92XzRLkJbTcGmXepE/UVOG6E/0YnhfS+q26utWcuxzpooyeD2cDlK1/8w9d28VzsRjbLuALbmGlp8+d7EzS6Au7lMpZ+ECMZvQmzwJ+eLOpxR+2chdUExp8ogQyq3v9l68rX4jCwjg0+PYKAEEzcU4wHFY2ZcdIHfWL1okD3SszT0GZMyKdZJrg1L2AeerB4tC0C4crp2EHGo5FYdSP7lwkeR2ocmnR+Ia8CYviUJlzOjhRZef9xuVOn3qcjow3fQgivsAmKKkg4+sA8F8/GWeDiGNhg8JM8KtFPMYWWkx5TVFX5t73kiNRJqjlIGVXtGZFCV4gzt0xcDopuZ6xz8r9Rzafpf9ywev8jh8592gHFIqpStZPuJxmDDMrNN0uBE3V+oscdoIzTJbRJ/t+sVvqnReJOgDJKk10fjisJwqyZBmnmn2BSFj8BvVtCMEbkuPOKdzw7eA11GPs04Qw8zWtkaZWwiO/wwpojqN6K0jY5RnNZA7vn4hPSul+nKCkVnVwQvg1zVxcSCtqORmB9KrJaBbssbCQivGJVJfVTt+hYxOtq4ZvWl8f4QAQZ0zGPffCgl9s6yT4vlvIdpu4YhBwA25wtQWZsc6GJYGWHyvSdeuh3mmUI9DSq13Fsp8C1MU3tqc04/df9LoTUXVXI5INOw/e8C7Hd+5CvbkMEFnnrUUmskEw==";

fn sbox_slice(word_size: usize) -> Vec<u8> {
    let raw = BASE64_STD.decode(SBOX_B64).expect("valid sbox base64");
    raw[word_size * 256..(word_size + 1) * 256].to_vec()
}

pub(crate) fn aes_mix(rows: &mut [[u8; 4]; 4]) {
    let xt = |x: u8| -> u8 { (x << 1) ^ if (x & 128) != 0 { 0x1b } else { 0 } };
    for i in 0..4 {
        let t = rows[0][i] ^ rows[1][i] ^ rows[2][i] ^ rows[3][i];
        let u = rows[0][i];
        rows[0][i] ^= t ^ xt(rows[0][i] ^ rows[1][i]);
        rows[1][i] ^= t ^ xt(rows[1][i] ^ rows[2][i]);
        rows[2][i] ^= t ^ xt(rows[2][i] ^ rows[3][i]);
        rows[3][i] ^= t ^ xt(rows[3][i] ^ u);
    }
}

pub struct AesV3 {
    sbox: Vec<u8>,
    con2: [usize; 4],
    order: [usize; 16],
    keys: [[u8; 4]; 12],
}

impl AesV3 {
    pub fn new(key: &[u8; 16], khronos: u32) -> Self {
        let word_size = (khronos & 3) as usize;
        let sbox = sbox_slice(word_size);
        let con2 = [
            [1, 0, 2, 3],
            [2, 0, 3, 1],
            [0, 1, 3, 2],
            [1, 0, 2, 3],
        ][word_size];
        let order = [
            [0, 9, 14, 11, 4, 13, 2, 7, 8, 1, 6, 15, 12, 5, 10, 3],
            [0, 9, 14, 15, 4, 13, 2, 7, 8, 1, 6, 3, 12, 5, 10, 11],
            [0, 9, 14, 7, 4, 13, 2, 11, 8, 1, 6, 3, 12, 5, 10, 15],
            [0, 9, 14, 11, 4, 13, 2, 7, 8, 1, 6, 15, 12, 5, 10, 3],
        ][word_size];
        let init_val = [0xca02_5ddcu32, 0x823d_c546, 0xc942_0583, 0xc298_225f][word_size];
        let init_le = init_val.to_le_bytes();
        let mut expanded = [0u8; 48];
        for i in 0..16 {
            expanded[i] = init_le[i % 4] ^ key[i];
        }
        let mut rounds: u32 = 8;
        for i in 4..12 {
            let at = 4 * (i - 1);
            let mut a = expanded[at];
            let mut b = expanded[at + 1];
            let mut c = expanded[at + 2];
            let mut d = expanded[at + 3];
            if (i & 3) == 0 {
                let t = ((init_val >> (rounds & 24)) as u8) ^ sbox[b as usize];
                b = sbox[c as usize];
                c = sbox[d as usize];
                d = sbox[a as usize];
                a = t;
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
        Self { sbox, con2, order, keys }
    }

    fn add_con(&self, rows: &mut [[u8; 4]; 4], keys: &[[u8; 4]]) {
        for i in 0..4 {
            for j in 0..4 {
                rows[i][j] ^= keys[i][self.con2[j]];
            }
        }
    }

    fn sub(&self, rows: &mut [[u8; 4]; 4]) {
        for i in 0..4 {
            for j in 0..4 {
                rows[i][j] = self.sbox[rows[i][j] as usize];
            }
        }
        let old = *rows;
        for i in 0..4 {
            rows[i] = old[self.con2[i]];
        }
    }

    fn shift(&self, rows: &mut [[u8; 4]; 4]) {
        let mut flat = [0u8; 16];
        for i in 0..4 {
            flat[i * 4..i * 4 + 4].copy_from_slice(&rows[i]);
        }
        for i in 0..16 {
            rows[i / 4][i % 4] = flat[self.order[i]];
        }
    }

    fn shift_con(&self, rows: &mut [[u8; 4]; 4]) {
        let old = *rows;
        for i in 0..4 {
            for j in 0..4 {
                rows[i][j] = old[i][self.con2[j]];
            }
        }
    }

    fn block(&self, value: &[u8; 16]) -> [u8; 16] {
        let mut rows = [[0u8; 4]; 4];
        for i in 0..4 {
            rows[i].copy_from_slice(&value[i * 4..i * 4 + 4]);
        }
        self.add_con(&mut rows, &self.keys[0..4]);
        for i in 1..3 {
            self.sub(&mut rows);
            self.shift(&mut rows);
            if i == 1 {
                self.shift_con(&mut rows);
                aes_mix(&mut rows);
            }
            self.add_con(&mut rows, &self.keys[i * 4..(i + 1) * 4]);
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

    pub fn encrypt(&self, source: &[u8], iv: &[u8; 16]) -> Vec<u8> {
        let mut plaintext = [0u8; 32];
        for i in 0..31 {
            let at = i * 8;
            let n0 = (source[at] >> 4) & 2;
            let n1 = n0 | (source[at + 1] & 64);
            let n2 = n1 | ((source[at + 2] >> 2) & 1);
            let n3 = n2 | ((source[at + 3] << 3) & 128);
            let n4 = n3 | ((source[at + 4] >> 1) & 4);
            let n5 = n4 | ((source[at + 5] << 3) & 16);
            let n6 = n5 | ((source[at + 6] << 5) & 32);
            plaintext[i] = n6 | ((source[at + 7] >> 4) & 8);
        }
        plaintext[31] = 1;

        let mut key = [0u8; 32];
        let mut prev = *iv;
        for chunk_idx in 0..2 {
            let mut xored = [0u8; 16];
            for j in 0..16 {
                xored[j] = plaintext[chunk_idx * 16 + j] ^ prev[j];
            }
            let val = self.block(&xored);
            key[chunk_idx * 16..(chunk_idx + 1) * 16].copy_from_slice(&val);
            prev = val;
        }

        let mut out = Vec::with_capacity(1 + source.len());
        out.push(key[31]);
        out.extend_from_slice(source);
        for i in 0..31 {
            let at = 1 + i * 8;
            let k = key[i];
            out[at] = (out[at] & 0xdf) | ((k << 4) & 32);
            out[at + 1] = (out[at + 1] & 0xbf) | (k & 64);
            out[at + 2] = (out[at + 2] & 0xfb) | ((k << 2) & 4);
            out[at + 3] = (out[at + 3] & 0xef) | ((k >> 3) & 16);
            out[at + 4] = (out[at + 4] & 0xf7) | (k.wrapping_add(k) & 8);
            out[at + 5] = (out[at + 5] & 0xfd) | ((k >> 3) & 2);
            out[at + 6] = (out[at + 6] & 0xfe) | ((k >> 5) & 1);
            out[at + 7] = (out[at + 7] & 0x7f) | ((k << 4) & 128);
        }
        out
    }
}

pub fn xmxor(data: &[u8], key: &[u8]) -> Vec<u8> {
    let n = data.len();
    let mut encoded = vec![0u8; n];
    for i in 0..n {
        let at = (i * 4) & 28;
        let d0 = key[at];
        let d1 = key[at + 1];
        let mut d2 = data[i].rotate_left(4).wrapping_add(d0);
        d2 = (!d2) ^ d1;
        d2 = d2.rotate_left(3);
        d2 = d2.wrapping_add(d1);
        d2 ^= d0;
        encoded[n - i - 1] = !d2;
    }
    let last = encoded[n - 1] ^ encoded[n - 2];
    let first = encoded[0];
    encoded[0] = (!last).wrapping_add(first);
    encoded[1] = (encoded[0] ^ encoded[n - 1] ^ 254).wrapping_add(encoded[1]);
    encoded[2] = encoded[2].wrapping_add(last.wrapping_sub(first) ^ encoded[1].rotate_left(3) ^ 2);
    for i in 0..n.saturating_sub(4) {
        let temp = encoded[i + 2].rotate_left(3) ^ encoded[i + 1] ^ ((i + 3) as u8);
        encoded[i + 3] = (!temp).wrapping_add(encoded[i + 3]);
    }
    encoded[n - 1] ^= encoded[n - 2];
    let mut sum: u32 = 0;
    for i in 0..n - 1 {
        sum = sum.wrapping_add(encoded[i + 1] as u32);
    }
    encoded[0] = (encoded[0] ^ encoded[1]).wrapping_add(sum as u8);
    encoded
}

pub fn key_hash(sign_key: &[u8], random: u32) -> ([u8; 32], [u8; 4]) {
    let mut input = Vec::with_capacity(sign_key.len() * 2 + 4);
    input.extend_from_slice(sign_key);
    input.extend_from_slice(&random.to_le_bytes());
    input.extend_from_slice(sign_key);
    let hash = sm3(&input);
    let d1 = (random >> 16) & 255;
    let d2 = !(((d1 << 11) | (random >> 24)) ^ (d1 >> 5) ^ d1);
    (hash, d2.to_le_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hongguo::sign::hex_lower;

    #[test]
    fn matches_js_xmxor_and_aes_v3_golden_vectors() {
        let msg = b"hello-medusa-payload-0123456789!";
        let key = [0x5au8; 32];
        assert_eq!(
            hex_lower(&xmxor(msg, &key)),
            "9892a78bbfcbd6c3c418754afb145679cb76ba527099b4fb3327f20034668dac"
        );

        let mut packed = [0u8; 260];
        for i in 0..packed.len() {
            packed[i] = ((i * 37 + 13) & 255) as u8;
        }
        let k: [u8; 16] = [
            0xf1, 0x59, 0x33, 0x76, 0x76, 0x6e, 0xa9, 0x8d,
            0x34, 0xf3, 0x1b, 0x05, 0x7a, 0x9d, 0x5b, 0xe4,
        ];
        let iv: [u8; 16] = [
            0x1f, 0xe1, 0x09, 0xa4, 0x12, 0x52, 0x83, 0xf4,
            0x18, 0xde, 0x9e, 0x05, 0x1a, 0x96, 0x9e, 0x12,
        ];
        let enc = AesV3::new(&k, 1_700_000_002).encrypt(&packed, &iv);
        assert_eq!(
            hex_lower(&enc[0..32]),
            "a32d32536ca9c4eb90151a7fb4c1ee13385d82a7ccf1143be085aacfe4113e62"
        );
        assert_eq!(
            hex_lower(&enc[enc.len() - 16..]),
            "59749b40e50a2f54799ec3e80d32577c"
        );
    }
}
