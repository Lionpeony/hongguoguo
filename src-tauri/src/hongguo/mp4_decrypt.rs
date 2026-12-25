//! CENC-AES-CTR 加密 MP4 解密（纯 Rust 实现，与 `src/native/hongguo.js` 中的
//! `decryptSample` / `parseBoxes` / `rebuildMoov` / `decryptMp4Buffer` /
//! `createStreamingMp4Decryptor` 对齐）。
//!
//! 密钥固定为 16 字节 AES-128，nonce 取 8 字节，计数器块为
//! `nonce(8) || big_endian_u64(block_index)`，使用 AES-128-ECB 生成密钥流后异或。
#![allow(dead_code)]

use std::collections::HashMap;

use aes::cipher::generic_array::GenericArray;
use aes::cipher::{BlockEncrypt, KeyInit};
use aes::Aes128;

fn typ_eq(a: &[u8; 4], b: &[u8; 4]) -> bool {
    a == b
}

fn is_container(typ: &[u8; 4]) -> bool {
    [
        b"moov", b"trak", b"mdia", b"minf", b"stbl", b"edts", b"dinf", b"udta", b"meta",
    ]
    .iter()
    .any(|t| typ_eq(typ, t))
}

fn is_pruned(typ: &[u8; 4]) -> bool {
    [b"senc", b"saio", b"saiz", b"sgpd", b"sbgp"]
        .iter()
        .any(|t| typ_eq(typ, t))
}

fn invalid_mp4() -> String {
    "MP4 结构异常，无法解密".to_string()
}

fn read_u32(data: &[u8], off: usize) -> Option<u32> {
    let end = off.checked_add(4)?;
    if end > data.len() {
        return None;
    }
    let bytes: [u8; 4] = data[off..end].try_into().ok()?;
    Some(u32::from_be_bytes(bytes))
}

fn read_u64(data: &[u8], off: usize) -> Option<u64> {
    let end = off.checked_add(8)?;
    if end > data.len() {
        return None;
    }
    let bytes: [u8; 8] = data[off..end].try_into().ok()?;
    Some(u64::from_be_bytes(bytes))
}

/// 解析一段数据内的 MP4 Box 序列。
fn parse_boxes(data: &[u8], start: usize, end: usize) -> Vec<Mp4Box> {
    let mut boxes = Vec::new();
    let end = end.min(data.len());
    let mut off = start;
    while off + 8 <= end {
        let Some(raw_size) = read_u32(data, off) else {
            break;
        };
        let mut typ = [0u8; 4];
        typ.copy_from_slice(&data[off + 4..off + 8]);
        let mut size = raw_size as u64;
        let mut hdr = 8usize;
        if raw_size == 1 {
            let Some(big) = read_u64(data, off + 8) else {
                break;
            };
            size = big;
            hdr = 16;
        } else if raw_size == 0 {
            size = (end - off) as u64;
        }
        if size < hdr as u64 {
            break;
        }
        let Ok(size_usize) = usize::try_from(size) else {
            break;
        };
        let Some(box_end) = off.checked_add(size_usize) else {
            break;
        };
        if box_end > end {
            break;
        }
        let children = if is_container(&typ) {
            Some(parse_boxes(data, off + hdr, box_end))
        } else {
            None
        };
        boxes.push(Mp4Box {
            typ,
            off,
            size: size_usize,
            hdr,
            children,
        });
        off = box_end;
    }
    boxes
}

#[derive(Debug, Clone)]
struct Mp4Box {
    typ: [u8; 4],
    off: usize,
    size: usize,
    hdr: usize,
    children: Option<Vec<Mp4Box>>,
}

/// 解析 32 位十六进制内容密钥。
pub fn parse_content_key(raw: &str) -> Option<[u8; 16]> {
    let s = raw.trim();
    if s.len() != 32 || !s.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    fn val(b: u8) -> u8 {
        match b {
            b'0'..=b'9' => b - b'0',
            b'a'..=b'f' => b - b'a' + 10,
            b'A'..=b'F' => b - b'A' + 10,
            _ => 0,
        }
    }
    let bytes = s.as_bytes();
    let mut out = [0u8; 16];
    for i in 0..16 {
        out[i] = (val(bytes[i * 2]) << 4) | val(bytes[i * 2 + 1]);
    }
    Some(out)
}

/// CENC-AES-CTR 就地解密一个 sample（与加密共用同一异或密钥流）。
pub fn decrypt_sample(key: &[u8; 16], nonce: &[u8; 8], buf: &mut [u8]) {
    if buf.is_empty() {
        return;
    }
    let cipher = Aes128::new(GenericArray::from_slice(key));
    for (k, chunk) in buf.chunks_mut(16).enumerate() {
        let mut counter = [0u8; 16];
        counter[..8].copy_from_slice(nonce);
        counter[8..].copy_from_slice(&(k as u64).to_be_bytes());
        let mut block = GenericArray::clone_from_slice(&counter);
        cipher.encrypt_block(&mut block);
        for (i, byte) in chunk.iter_mut().enumerate() {
            *byte ^= block[i];
        }
    }
}

fn prune_box(b: &mut Mp4Box) {
    if let Some(children) = b.children.as_mut() {
        children.retain(|c| !is_pruned(&c.typ));
        for c in children.iter_mut() {
            prune_box(c);
        }
    }
}

fn collect_descendants<'a>(children: &'a [Mp4Box], out: &mut Vec<&'a Mp4Box>) {
    for c in children {
        out.push(c);
        if let Some(ch) = &c.children {
            collect_descendants(ch, out);
        }
    }
}

fn collect_all<'a>(boxes: &'a [Mp4Box], out: &mut Vec<&'a Mp4Box>) {
    for b in boxes {
        if let Some(ch) = &b.children {
            collect_all(ch, out);
        }
        out.push(b);
    }
}

fn build_stsd(data: &[u8], b: &Mp4Box) -> Result<Vec<u8>, String> {
    let content = b.off + 8;
    if content + 8 > data.len() {
        return Err(invalid_mp4());
    }
    let count = read_u32(data, content + 4).ok_or_else(invalid_mp4)? as usize;
    let mut p = content + 8;
    let mut entries: Vec<Vec<u8>> = Vec::with_capacity(count.min(64));
    for _ in 0..count {
        let esize = read_u32(data, p).ok_or_else(invalid_mp4)? as usize;
        let entry_end = p.checked_add(esize).ok_or_else(invalid_mp4)?;
        if esize < 8 || entry_end > data.len() {
            return Err(invalid_mp4());
        }
        let etyp: [u8; 4] = [data[p + 4], data[p + 5], data[p + 6], data[p + 7]];
        if typ_eq(&etyp, b"encv") || typ_eq(&etyp, b"enca") {
            let hdr_size = if typ_eq(&etyp, b"encv") { 78usize } else { 28usize };
            if esize < 8 + hdr_size {
                return Err(invalid_mp4());
            }
            let children = parse_boxes(data, p + 8 + hdr_size, p + esize);
            let new_type: [u8; 4] = if typ_eq(&etyp, b"enca") {
                *b"mp4a"
            } else {
                let sinf = children.iter().find(|c| typ_eq(&c.typ, b"sinf"));
                let original: Option<[u8; 4]> = sinf.and_then(|s| {
                    let inner = parse_boxes(data, s.off + s.hdr, s.off + s.size);
                    inner.into_iter().find(|c| typ_eq(&c.typ, b"frma")).and_then(|frma| {
                        if frma.size == frma.hdr + 4 {
                            let o = frma.off + frma.hdr;
                            data.get(o..o + 4).map(|s| [s[0], s[1], s[2], s[3]])
                        } else {
                            None
                        }
                    })
                });
                let avc = children.iter().any(|c| typ_eq(&c.typ, b"avcC"));
                let hevc = children.iter().any(|c| typ_eq(&c.typ, b"hvcC"));
                let detected = original.or_else(|| {
                    if avc && !hevc {
                        Some(*b"avc1")
                    } else if hevc && !avc {
                        Some(*b"hvc1")
                    } else {
                        None
                    }
                });
                let Some(nt) = detected else {
                    return Err("无法确定加密视频的原始编码（codec），请更换片源重试。".to_string());
                };
                let is_avc_type = typ_eq(&nt, b"avc1") || typ_eq(&nt, b"avc3");
                let is_hevc_type = typ_eq(&nt, b"hvc1") || typ_eq(&nt, b"hev1");
                if !(is_avc_type || is_hevc_type)
                    || (is_avc_type && (!avc || hevc))
                    || (is_hevc_type && (!hevc || avc))
                {
                    return Err("无法确定加密视频的原始编码（codec），请更换片源重试。".to_string());
                }
                nt
            };
            let mut entry = vec![0u8; 8 + hdr_size];
            entry[4..8].copy_from_slice(&new_type);
            entry[8..8 + hdr_size].copy_from_slice(&data[p + 8..p + 8 + hdr_size]);
            for c in &children {
                if !typ_eq(&c.typ, b"sinf") && c.off + c.size <= data.len() {
                    entry.extend_from_slice(&data[c.off..c.off + c.size]);
                }
            }
            let len = entry.len() as u32;
            entry[0..4].copy_from_slice(&len.to_be_bytes());
            entries.push(entry);
        } else {
            entries.push(data[p..entry_end].to_vec());
        }
        p = entry_end;
    }
    if b.off + 16 > data.len() {
        return Err(invalid_mp4());
    }
    let mut full = Vec::with_capacity(16 + entries.iter().map(Vec::len).sum::<usize>());
    full.extend_from_slice(&data[b.off..b.off + 16]);
    full[12..16].copy_from_slice(&(entries.len() as u32).to_be_bytes());
    for e in entries {
        full.extend_from_slice(&e);
    }
    let len = full.len() as u32;
    full[0..4].copy_from_slice(&len.to_be_bytes());
    Ok(full)
}

fn serialize_box(b: &Mp4Box, data: &[u8], patches: &HashMap<usize, Vec<u8>>) -> Vec<u8> {
    if let Some(children) = &b.children {
        let mut body = Vec::new();
        for c in children {
            body.extend_from_slice(&serialize_box(c, data, patches));
        }
        let mut out = Vec::with_capacity(b.hdr + body.len());
        out.extend_from_slice(&data[b.off..b.off + b.hdr]);
        if b.hdr == 8 {
            let size = (8 + body.len()) as u32;
            out[0..4].copy_from_slice(&size.to_be_bytes());
        } else {
            out[0..4].copy_from_slice(&1u32.to_be_bytes());
            out[8..16].copy_from_slice(&((16 + body.len()) as u64).to_be_bytes());
        }
        out.extend_from_slice(&body);
        out
    } else if let Some(patch) = patches.get(&b.off) {
        patch.clone()
    } else {
        data[b.off..(b.off + b.size).min(data.len())].to_vec()
    }
}

fn rebuild_moov(
    data: &mut [u8],
    moov_off: usize,
    moov_size: usize,
    top: &[Mp4Box],
) -> Result<Vec<u8>, String> {
    let moov_box = top
        .iter()
        .find(|b| typ_eq(&b.typ, b"moov"))
        .ok_or_else(|| "no moov box".to_string())?;
    rebuild_moov_with_threshold(data, (moov_off + moov_size) as u64, moov_size, moov_box)
}

fn rebuild_moov_with_threshold(
    data: &mut [u8],
    threshold: u64,
    moov_size: usize,
    moov_box: &Mp4Box,
) -> Result<Vec<u8>, String> {
    let mut tree = moov_box.clone();
    prune_box(&mut tree);

    let mut patches: HashMap<usize, Vec<u8>> = HashMap::new();
    {
        let mut descendants: Vec<&Mp4Box> = Vec::new();
        if let Some(children) = &tree.children {
            collect_descendants(children, &mut descendants);
        }
        for b in descendants {
            if typ_eq(&b.typ, b"stsd") {
                let patch = build_stsd(data, b)?;
                patches.insert(b.off, patch);
            }
        }
    }

    let first = serialize_box(&tree, data, &patches);
    let delta = moov_size as i64 - first.len() as i64;

    {
        let mut stcos: Vec<usize> = Vec::new();
        if let Some(children) = &tree.children {
            let mut descendants: Vec<&Mp4Box> = Vec::new();
            collect_descendants(children, &mut descendants);
            for b in descendants {
                if typ_eq(&b.typ, b"stco") {
                    stcos.push(b.off);
                }
            }
        }
        for stco_off in stcos {
            let nc = read_u32(data, stco_off + 12).ok_or_else(invalid_mp4)? as usize;
            for i in 0..nc {
                let Some(pos) = stco_off
                    .checked_add(16)
                    .and_then(|base| base.checked_add(i.saturating_mul(4)))
                else {
                    return Err(invalid_mp4());
                };
                let v = read_u32(data, pos).ok_or_else(invalid_mp4)?;
                if v as u64 >= threshold {
                    let nv = v as i64 - delta;
                    if nv < 0 || nv > u32::MAX as i64 {
                        return Err(invalid_mp4());
                    }
                    data[pos..pos + 4].copy_from_slice(&(nv as u32).to_be_bytes());
                }
            }
        }
    }

    Ok(serialize_box(&tree, data, &patches))
}

struct TrackInfo {
    sizes: Vec<u32>,
    offs: Vec<u64>,
    ivs: Vec<[u8; 8]>,
}

fn read_track_samples(moov_data: &[u8], stbl: &Mp4Box, require_senc: bool) -> Option<TrackInfo> {
    let children = stbl.children.as_deref().unwrap_or(&[]);
    let get = |t: &[u8; 4]| children.iter().find(|c| typ_eq(&c.typ, t));
    let stsz = get(b"stsz")?;
    let stco = get(b"stco")?;
    let stsc = get(b"stsc")?;
    let senc = get(b"senc");
    if require_senc && senc.is_none() {
        return None;
    }

    let ss = read_u32(moov_data, stsz.off + 12)?;
    let n = read_u32(moov_data, stsz.off + 16)? as usize;
    let mut sizes: Vec<u32> = Vec::with_capacity(n.min(1_000_000));
    if ss == 0 {
        for i in 0..n {
            sizes.push(read_u32(moov_data, stsz.off + 20 + i * 4)?);
        }
    } else {
        sizes.resize(n, ss);
    }

    let nc = read_u32(moov_data, stco.off + 12)? as usize;
    let mut chunk_offs: Vec<u64> = Vec::with_capacity(nc.min(1_000_000));
    for i in 0..nc {
        chunk_offs.push(read_u32(moov_data, stco.off + 16 + i * 4)? as u64);
    }

    let ns = read_u32(moov_data, stsc.off + 12)? as usize;
    let mut stsc_tab: Vec<(u32, u32)> = Vec::with_capacity(ns.min(100_000));
    for i in 0..ns {
        let base = stsc.off + 16 + i * 12;
        let fc = read_u32(moov_data, base)?;
        let spc = read_u32(moov_data, base + 4)?;
        stsc_tab.push((fc, spc));
    }

    let mut ivs: Vec<[u8; 8]> = Vec::new();
    if let Some(senc) = senc {
        let sc = read_u32(moov_data, senc.off + 12)? as usize;
        for i in 0..sc {
            let p = senc.off + 16 + i * 8;
            let Some(raw) = moov_data.get(p..p + 8) else {
                break;
            };
            ivs.push(raw.try_into().ok()?);
        }
    }

    let mut chunk_spc: Vec<u32> = vec![0; nc];
    for i in 0..stsc_tab.len() {
        let fc = stsc_tab[i].0 as usize;
        let spc = stsc_tab[i].1;
        let nxt = if i + 1 < stsc_tab.len() {
            stsc_tab[i + 1].0 as usize
        } else {
            nc + 1
        };
        let start = fc.saturating_sub(1);
        let end = nxt.saturating_sub(1).min(nc);
        for slot in chunk_spc.iter_mut().take(end).skip(start) {
            *slot = spc;
        }
    }

    let mut offs: Vec<u64> = Vec::new();
    let mut si = 0usize;
    for (ci, &chunk_off) in chunk_offs.iter().enumerate() {
        let mut off = chunk_off;
        let spc = if chunk_spc[ci] == 0 { 1 } else { chunk_spc[ci] } as usize;
        for _ in 0..spc {
            if si >= n {
                break;
            }
            offs.push(off);
            off = off.saturating_add(sizes[si] as u64);
            si += 1;
        }
    }

    Some(TrackInfo { sizes, offs, ivs })
}

/// 解密完整的加密 MP4 字节流：解密每个 sample，并重建（清理加密元数据的）moov。
pub fn decrypt_mp4_buffer(mut data: Vec<u8>, key: &[u8; 16]) -> Result<Vec<u8>, String> {
    let total = data.len();
    let top = parse_boxes(&data, 0, total);
    let moov = top
        .iter()
        .find(|b| typ_eq(&b.typ, b"moov"))
        .cloned()
        .ok_or_else(|| "no moov box found in MP4".to_string())?;

    let mut all: Vec<&Mp4Box> = Vec::new();
    collect_all(&top, &mut all);
    let mut tracks: Vec<TrackInfo> = Vec::new();
    for b in all {
        if typ_eq(&b.typ, b"stbl") {
            if let Some(info) = read_track_samples(&data, b, false) {
                tracks.push(info);
            }
        }
    }

    for ti in &tracks {
        for i in 0..ti.offs.len() {
            let Some(&size_u32) = ti.sizes.get(i) else {
                break;
            };
            let off = ti.offs[i];
            let sz = size_u32 as u64;
            let Some(end) = off.checked_add(sz) else {
                continue;
            };
            if end > total as u64 {
                continue;
            }
            if i < ti.ivs.len() {
                let off_usize = off as usize;
                let sz_usize = sz as usize;
                decrypt_sample(key, &ti.ivs[i], &mut data[off_usize..off_usize + sz_usize]);
            }
        }
    }

    let new_moov = rebuild_moov(&mut data, moov.off, moov.size, &top)?;
    let mut out = Vec::with_capacity(total);
    for b in &top {
        if typ_eq(&b.typ, b"moov") {
            out.extend_from_slice(&new_moov);
        } else {
            out.extend_from_slice(&data[b.off..b.off + b.size]);
        }
    }
    Ok(out)
}

/// 流式解密本地加密 MP4 文件到目标路径：仅把 `moov` 读入内存，其余 box 按 1MB 分块复制，
/// 再原地按 sample 解密写回，避免整文件 2× 内存峰值。
pub fn decrypt_mp4_file(
    src_path: &std::path::Path,
    dst_path: &std::path::Path,
    key: &[u8; 16],
) -> Result<u64, String> {
    use std::fs::{File, OpenOptions};
    use std::io::{Read, Seek, SeekFrom, Write};

    const MAX_MOOV_BYTES: u64 = 64 * 1024 * 1024;
    const COPY_BUF_BYTES: usize = 1024 * 1024;

    let mut src = File::open(src_path).map_err(|e| format!("open src mp4 failed: {}", e))?;
    let total = src
        .metadata()
        .map_err(|e| format!("stat src mp4 failed: {}", e))?
        .len();

    // 1. 仅扫描顶层 box 头部
    let mut top_meta: Vec<([u8; 4], u64, u64)> = Vec::new();
    let mut pos: u64 = 0;
    while pos + 8 <= total {
        src.seek(SeekFrom::Start(pos))
            .map_err(|e| format!("seek box failed: {}", e))?;
        let mut hdr = [0u8; 8];
        if src.read_exact(&mut hdr).is_err() {
            break;
        }
        let sz32 = u32::from_be_bytes([hdr[0], hdr[1], hdr[2], hdr[3]]) as u64;
        let typ = [hdr[4], hdr[5], hdr[6], hdr[7]];
        let size = if sz32 == 1 {
            if pos + 16 > total {
                break;
            }
            let mut ext = [0u8; 8];
            if src.read_exact(&mut ext).is_err() {
                break;
            }
            u64::from_be_bytes(ext)
        } else if sz32 == 0 {
            total - pos
        } else {
            sz32
        };
        if size < 8 || pos.saturating_add(size) > total {
            break;
        }
        top_meta.push((typ, pos, size));
        pos += size;
    }

    let Some((_, moov_off, moov_size)) = top_meta.iter().find(|(t, _, _)| typ_eq(t, b"moov")).copied() else {
        return Err("no moov box found in MP4".to_string());
    };
    if moov_size > MAX_MOOV_BYTES {
        return Err("moov box exceeds maximum supported size".to_string());
    }

    // 2. 仅将 moov 读入内存，解析 tracks 并重建 moov
    let mut moov_buf = vec![0u8; moov_size as usize];
    src.seek(SeekFrom::Start(moov_off))
        .map_err(|e| format!("seek moov failed: {}", e))?;
    src.read_exact(&mut moov_buf)
        .map_err(|e| format!("read moov failed: {}", e))?;

    let moov_top = parse_boxes(&moov_buf, 0, moov_buf.len());
    let Some(moov_box) = moov_top.iter().find(|b| typ_eq(&b.typ, b"moov")) else {
        return Err("failed to parse moov box".to_string());
    };
    let mut all: Vec<&Mp4Box> = Vec::new();
    collect_all(&moov_top, &mut all);
    let mut tracks: Vec<TrackInfo> = Vec::new();
    for b in all {
        if typ_eq(&b.typ, b"stbl") {
            if let Some(info) = read_track_samples(&moov_buf, b, false) {
                tracks.push(info);
            }
        }
    }

    let moov_end = moov_off + moov_size;
    let new_moov = rebuild_moov_with_threshold(&mut moov_buf, moov_end, moov_size as usize, moov_box)?;
    let delta = moov_size as i64 - new_moov.len() as i64;

    // 3. 分块复制所有顶层 box（moov 替换为 new_moov）
    let mut dst = OpenOptions::new()
        .create(true)
        .read(true)
        .write(true)
        .truncate(true)
        .open(dst_path)
        .map_err(|e| format!("open dst mp4 failed: {}", e))?;

    let mut copy_buf = vec![0u8; COPY_BUF_BYTES];
    let mut out_size: u64 = 0;
    for (typ, orig_off, orig_size) in &top_meta {
        if typ_eq(typ, b"moov") {
            dst.write_all(&new_moov)
                .map_err(|e| format!("write moov failed: {}", e))?;
            out_size += new_moov.len() as u64;
        } else {
            src.seek(SeekFrom::Start(*orig_off))
                .map_err(|e| format!("seek src box failed: {}", e))?;
            let mut rem = *orig_size;
            while rem > 0 {
                let want = (rem.min(COPY_BUF_BYTES as u64)) as usize;
                src.read_exact(&mut copy_buf[..want])
                    .map_err(|e| format!("read src box failed: {}", e))?;
                dst.write_all(&copy_buf[..want])
                    .map_err(|e| format!("write dst box failed: {}", e))?;
                rem -= want as u64;
            }
            out_size += *orig_size;
        }
    }
    drop(copy_buf);
    drop(src);

    // 4. 按映射后的新偏移原地逐 sample 解密写回
    let mut sample_buf: Vec<u8> = Vec::new();
    for ti in &tracks {
        for i in 0..ti.offs.len() {
            let Some(&size_u32) = ti.sizes.get(i) else {
                break;
            };
            let orig_off = ti.offs[i];
            let sz = size_u32 as u64;
            if sz == 0 {
                continue;
            }
            let Some(orig_end) = orig_off.checked_add(sz) else {
                continue;
            };
            if orig_end > total || i >= ti.ivs.len() {
                continue;
            }
            let dst_off = if orig_off >= moov_end {
                let nv = orig_off as i64 - delta;
                if nv < 0 {
                    continue;
                }
                nv as u64
            } else {
                orig_off
            };
            if dst_off.saturating_add(sz) > out_size {
                continue;
            }
            let sz_usize = sz as usize;
            sample_buf.resize(sz_usize, 0);
            dst.seek(SeekFrom::Start(dst_off))
                .map_err(|e| format!("seek dst sample failed: {}", e))?;
            dst.read_exact(&mut sample_buf[..sz_usize])
                .map_err(|e| format!("read dst sample failed: {}", e))?;
            decrypt_sample(key, &ti.ivs[i], &mut sample_buf[..sz_usize]);
            dst.seek(SeekFrom::Start(dst_off))
                .map_err(|e| format!("seek dst sample write failed: {}", e))?;
            dst.write_all(&sample_buf[..sz_usize])
                .map_err(|e| format!("write dst sample failed: {}", e))?;
        }
    }
    dst.flush().map_err(|e| format!("flush dst mp4 failed: {}", e))?;
    Ok(out_size)
}

struct StreamSample {
    orig_off: u64,
    size: u64,
    nonce: [u8; 8],
}

/// `create_streaming_mp4_decryptor` 的结果。
pub enum StreamingCreate {
    Available(StreamingMp4Decryptor),
    /// header 缓冲区尚不足以覆盖 moov，需要至少这么多字节。
    NeedBytes(usize),
    /// 非 faststart、结构异常或无法识别，调用方应回退为整集下载后解密。
    Fallback,
}

/// 支持 HTTP Range 边下边解的流式解密上下文（要求 moov 位于文件前部）。
pub struct StreamingMp4Decryptor {
    pub header_out: Vec<u8>,
    pub moov_end_orig: u64,
    pub delta: i64,
    pub total_orig_size: u64,
    pub total_out_size: u64,
    pub initial_tail: Vec<u8>,
    samples: Vec<StreamSample>,
    key: [u8; 16],
}

impl StreamingMp4Decryptor {
    fn find_first_index(&self, target_orig: u64) -> usize {
        let mut lo = 0usize;
        let mut hi = self.samples.len();
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let s = &self.samples[mid];
            if s.orig_off.saturating_add(s.size) <= target_orig {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        lo
    }

    /// 把输出字节区间映射到需要从上游抓取的原始（加密）区间，包含所有与区间重叠的 sample。
    pub fn expand_orig_range(&self, orig_start: u64, orig_end: u64) -> (u64, u64) {
        let mut fetch_start = orig_start;
        let mut fetch_end = orig_end;
        let mut idx = self.find_first_index(orig_start);
        while idx < self.samples.len() && self.samples[idx].orig_off <= orig_end {
            let s = &self.samples[idx];
            if s.orig_off < fetch_start {
                fetch_start = s.orig_off;
            }
            let end = s.orig_off.saturating_add(s.size).saturating_sub(1);
            if end > fetch_end {
                fetch_end = end;
            }
            idx += 1;
        }
        let last = self.total_orig_size.saturating_sub(1);
        (fetch_start, fetch_end.min(last))
    }

    /// 就地解密一段原始区间（slice 的起始原始偏移为 `slice_orig_start`）。
    pub fn decrypt_range_in_place(&self, slice: &mut [u8], slice_orig_start: u64) {
        if slice.is_empty() {
            return;
        }
        let slice_orig_end = slice_orig_start
            .saturating_add(slice.len() as u64)
            .saturating_sub(1);
        let mut idx = self.find_first_index(slice_orig_start);
        while idx < self.samples.len() && self.samples[idx].orig_off <= slice_orig_end {
            let s = &self.samples[idx];
            idx += 1;
            if s.orig_off < slice_orig_start {
                continue;
            }
            let Ok(local) = usize::try_from(s.orig_off - slice_orig_start) else {
                continue;
            };
            let Ok(size) = usize::try_from(s.size) else {
                continue;
            };
            if local >= slice.len() {
                continue;
            }
            if local.checked_add(size).map_or(false, |e| e <= slice.len()) {
                decrypt_sample(&self.key, &s.nonce, &mut slice[local..local + size]);
            }
        }
    }
}

/// 尝试用文件头部的若干字节构建流式解密上下文。
pub fn create_streaming_mp4_decryptor(
    header_buf: &[u8],
    total_orig_size: u64,
    key: &[u8; 16],
) -> StreamingCreate {
    if total_orig_size == 0 || header_buf.len() < 8 {
        return StreamingCreate::Fallback;
    }
    let mut off = 0usize;
    let mut moov: Option<(usize, u64, usize)> = None;
    while off + 8 <= header_buf.len() {
        let Some(raw_size) = read_u32(header_buf, off) else {
            return StreamingCreate::Fallback;
        };
        let mut typ = [0u8; 4];
        typ.copy_from_slice(&header_buf[off + 4..off + 8]);
        let mut size = raw_size as u64;
        let mut hdr = 8usize;
        if raw_size == 1 {
            if off + 16 > header_buf.len() {
                return StreamingCreate::Fallback;
            }
            let Some(big) = read_u64(header_buf, off + 8) else {
                return StreamingCreate::Fallback;
            };
            size = big;
            hdr = 16;
        } else if raw_size == 0 {
            let Some(rem) = total_orig_size.checked_sub(off as u64) else {
                return StreamingCreate::Fallback;
            };
            size = rem;
        }
        if size < hdr as u64 {
            return StreamingCreate::Fallback;
        }
        if typ_eq(&typ, b"moov") {
            let Some(moov_end) = (off as u64).checked_add(size) else {
                return StreamingCreate::Fallback;
            };
            if moov_end > header_buf.len() as u64 {
                if moov_end > usize::MAX as u64 {
                    return StreamingCreate::Fallback;
                }
                return StreamingCreate::NeedBytes(moov_end as usize);
            }
            let Ok(moov_size) = usize::try_from(size) else {
                return StreamingCreate::Fallback;
            };
            moov = Some((off, size, moov_size));
            break;
        }
        let Some(end) = (off as u64).checked_add(size) else {
            return StreamingCreate::Fallback;
        };
        if end > header_buf.len() as u64 {
            return StreamingCreate::Fallback;
        }
        let Ok(end_usize) = usize::try_from(end) else {
            return StreamingCreate::Fallback;
        };
        off = end_usize;
    }
    let Some((moov_off, moov_size_u64, moov_size)) = moov else {
        return StreamingCreate::Fallback;
    };
    let moov_end_orig = moov_off as u64 + moov_size_u64;
    let Ok(moov_end_usize) = usize::try_from(moov_end_orig) else {
        return StreamingCreate::Fallback;
    };
    if moov_end_usize > header_buf.len() {
        return StreamingCreate::Fallback;
    }
    let mut moov_slice = header_buf[..moov_end_usize].to_vec();
    let top = parse_boxes(&moov_slice, 0, moov_end_usize);
    let mut samples: Vec<StreamSample> = Vec::new();
    {
        let mut all: Vec<&Mp4Box> = Vec::new();
        collect_all(&top, &mut all);
        for b in all {
            if !typ_eq(&b.typ, b"stbl") {
                continue;
            }
            let Some(info) = read_track_samples(&moov_slice, b, true) else {
                continue;
            };
            let sc = info.ivs.len();
            let children = b.children.as_deref().unwrap_or(&[]);
            let _ = children;
            for si in 0..info.offs.len() {
                if si >= info.sizes.len() || si >= sc {
                    break;
                }
                let cur_off = info.offs[si];
                let sz = info.sizes[si] as u64;
                let Some(end) = cur_off.checked_add(sz) else {
                    continue;
                };
                if cur_off >= moov_end_orig && end <= total_orig_size {
                    samples.push(StreamSample {
                        orig_off: cur_off,
                        size: sz,
                        nonce: info.ivs[si],
                    });
                }
            }
        }
    }

    let new_moov = match rebuild_moov(&mut moov_slice, moov_off, moov_size, &top) {
        Ok(v) => v,
        Err(_) => return StreamingCreate::Fallback,
    };
    let mut header_out = Vec::with_capacity(moov_off + new_moov.len());
    header_out.extend_from_slice(&header_buf[..moov_off]);
    header_out.extend_from_slice(&new_moov);
    let delta = new_moov.len() as i64 - moov_size as i64;
    let total_i = total_orig_size as i128 + delta as i128;
    if total_i <= 0 || total_i > u64::MAX as i128 {
        return StreamingCreate::Fallback;
    }
    let initial_tail = header_buf[moov_end_usize..].to_vec();
    samples.sort_by_key(|s| s.orig_off);
    StreamingCreate::Available(StreamingMp4Decryptor {
        header_out,
        moov_end_orig,
        delta,
        total_orig_size,
        total_out_size: total_i as u64,
        initial_tail,
        samples,
        key: *key,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn box_bytes(typ: &[u8; 4], payload: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(8 + payload.len());
        out.extend_from_slice(&((8 + payload.len()) as u32).to_be_bytes());
        out.extend_from_slice(typ);
        out.extend_from_slice(payload);
        out
    }

    fn full_box(typ: &[u8; 4], payload: &[u8]) -> Vec<u8> {
        let mut body = vec![0u8; 4];
        body.extend_from_slice(payload);
        box_bytes(typ, &body)
    }

    fn build_with_offset(stco_offset: u32) -> (Vec<u8>, Vec<u8>, Vec<u8>, Vec<u8>) {
        // 占位：实际由下方 build_encrypted_fixture 直接组装；避免重复逻辑
        let _ = stco_offset;
        let ftyp = box_bytes(b"ftyp", b"isom\0\0\0\0isommp42");

        let mut entry = vec![0u8; 8 + 78];
        entry[4..8].copy_from_slice(b"encv");
        let frma = box_bytes(b"frma", b"avc1");
        let mut schm_body = vec![0u8; 4];
        schm_body.extend_from_slice(b"cenc");
        schm_body.extend_from_slice(&0x00010000u32.to_be_bytes());
        let schm = box_bytes(b"schm", &schm_body);
        let mut sinf_body = frma;
        sinf_body.extend_from_slice(&schm);
        let sinf = box_bytes(b"sinf", &sinf_body);
        let avcc = box_bytes(b"avcC", &[1, 0x42, 0, 0x1e, 0xff]);
        entry.extend_from_slice(&sinf);
        entry.extend_from_slice(&avcc);
        let esize = entry.len() as u32;
        entry[0..4].copy_from_slice(&esize.to_be_bytes());

        let mut stsd_body = vec![0u8; 4];
        stsd_body.extend_from_slice(&1u32.to_be_bytes());
        stsd_body.extend_from_slice(&entry);
        let stsd = box_bytes(b"stsd", &stsd_body);

        let mut stsc_body = vec![0u8; 4];
        stsc_body.extend_from_slice(&1u32.to_be_bytes());
        stsc_body.extend_from_slice(&1u32.to_be_bytes());
        stsc_body.extend_from_slice(&1u32.to_be_bytes());
        stsc_body.extend_from_slice(&1u32.to_be_bytes());
        let stsc = box_bytes(b"stsc", &stsc_body);

        let stsz = full_box(
            b"stsz",
            &{
                let mut b = Vec::new();
                b.extend_from_slice(&0u32.to_be_bytes());
                b.extend_from_slice(&1u32.to_be_bytes());
                b.extend_from_slice(&20u32.to_be_bytes());
                b
            },
        );
        let stco = full_box(
            b"stco",
            &{
                let mut b = Vec::new();
                b.extend_from_slice(&1u32.to_be_bytes());
                b.extend_from_slice(&stco_offset.to_be_bytes());
                b
            },
        );
        let senc = full_box(
            b"senc",
            &{
                let mut b = Vec::new();
                b.extend_from_slice(&1u32.to_be_bytes());
                b.extend_from_slice(&[1, 2, 3, 4, 5, 6, 7, 8]);
                b
            },
        );
        let mut stbl_body = Vec::new();
        stbl_body.extend_from_slice(&stsd);
        stbl_body.extend_from_slice(&stsc);
        stbl_body.extend_from_slice(&stsz);
        stbl_body.extend_from_slice(&stco);
        stbl_body.extend_from_slice(&senc);
        let stbl = box_bytes(b"stbl", &stbl_body);
        let minf = box_bytes(b"minf", &stbl);
        let mdia = box_bytes(b"mdia", &minf);
        let trak = box_bytes(b"trak", &mdia);
        let moov = box_bytes(b"moov", &trak);
        (ftyp, moov, stbl, stco)
    }

    fn make_fixture() -> (Vec<u8>, Vec<u8>, [u8; 16], u32) {
        let key = [0x11u8; 16];
        let nonce = [1u8, 2, 3, 4, 5, 6, 7, 8];
        let plain = b"hello cenc sample!!!".to_vec();
        let mut cipher = plain.clone();
        decrypt_sample(&key, &nonce, &mut cipher);

        // 先用占位偏移测出 moov 长度（长度与偏移值无关）
        let (ftyp, moov0, _, _) = build_with_offset(0);
        let offset = (ftyp.len() + moov0.len() + 8) as u32;
        let (_, moov, _, _) = build_with_offset(offset);
        assert_eq!(moov.len(), moov0.len());
        let mdat = box_bytes(b"mdat", &cipher);
        let mut file = Vec::new();
        file.extend_from_slice(&ftyp);
        file.extend_from_slice(&moov);
        file.extend_from_slice(&mdat);
        (file, plain, key, offset)
    }

    #[test]
    fn decrypts_full_mp4_and_rebuilds_moov() {
        let (file, plain, key, offset) = make_fixture();
        let orig_moov_len = {
            let top = parse_boxes(&file, 0, file.len());
            top.iter().find(|b| &b.typ == b"moov").unwrap().size
        };
        let out = decrypt_mp4_buffer(file, &key).expect("decrypt ok");
        let top = parse_boxes(&out, 0, out.len());
        let moov = top.iter().find(|b| &b.typ == b"moov").unwrap();
        let new_moov = &out[moov.off..moov.off + moov.size];
        assert!(new_moov.windows(4).any(|w| w == b"avc1"));
        assert!(!new_moov.windows(4).any(|w| w == b"encv"));
        assert!(!new_moov.windows(4).any(|w| w == b"senc"));
        assert!(!new_moov.windows(4).any(|w| w == b"sinf"));
        assert!(moov.size < orig_moov_len);
        // stco 偏移已按 moov 变化量修正，指向新文件的样本位置
        let mdat = top.iter().find(|b| &b.typ == b"mdat").unwrap();
        let new_offset = (mdat.off + mdat.hdr) as u32;
        assert_eq!(new_offset, offset - (orig_moov_len - moov.size) as u32);
        assert_eq!(&out[new_offset as usize..new_offset as usize + plain.len()], &plain[..]);
    }

    #[test]
    fn decrypts_file_matches_buffer_byte_for_byte() {
        let (file, _plain, key, _offset) = make_fixture();
        let expected = decrypt_mp4_buffer(file.clone(), &key).expect("buffer decrypt ok");
        let dir = std::env::temp_dir().join(format!("hg_mp4_dec_test_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let src_path = dir.join("enc.mp4");
        let dst_path = dir.join("dec.mp4");
        std::fs::write(&src_path, &file).expect("write enc");
        let out_size = decrypt_mp4_file(&src_path, &dst_path, &key).expect("file decrypt ok");
        let actual = std::fs::read(&dst_path).expect("read dec");
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(out_size as usize, expected.len());
        assert_eq!(actual, expected);
    }

    #[test]
    fn streaming_decryptor_serves_ranges() {
        let (file, plain, key, offset) = make_fixture();
        let top = parse_boxes(&file, 0, file.len());
        let moov = top.iter().find(|b| &b.typ == b"moov").unwrap();
        let moov_end = moov.off + moov.size;

        // header 仅覆盖 ftyp + 半个 moov → NeedBytes
        match create_streaming_mp4_decryptor(&file[..moov.off + 10], file.len() as u64, &key) {
            StreamingCreate::NeedBytes(n) => assert!(n >= moov_end),
            _ => panic!("expected NeedBytes"),
        }

        let header = &file[..moov_end + 4];
        let ctx = match create_streaming_mp4_decryptor(header, file.len() as u64, &key) {
            StreamingCreate::Available(c) => c,
            _ => panic!("expected Available"),
        };
        assert_eq!(ctx.moov_end_orig as usize, moov_end);
        assert!(ctx.delta < 0);
        assert_eq!(
            ctx.total_out_size as i64,
            file.len() as i64 + ctx.delta
        );
        assert!(String::from_utf8_lossy(&ctx.header_out).contains("avc1"));
        assert!(!String::from_utf8_lossy(&ctx.header_out).contains("encv"));

        // 输出样本区间 [offset + delta, offset + delta + len - 1] 映射回原始样本区间
        let out_start = offset as i64 + ctx.delta;
        let out_end = out_start + plain.len() as i64 - 1;
        let orig_start = (out_start - ctx.delta) as u64;
        let orig_end = (out_end - ctx.delta) as u64;
        let (fetch_start, fetch_end) = ctx.expand_orig_range(orig_start, orig_end);
        assert_eq!(fetch_start, offset as u64);
        assert_eq!(fetch_end, offset as u64 + plain.len() as u64 - 1);
        let mut slice = file[fetch_start as usize..=fetch_end as usize].to_vec();
        ctx.decrypt_range_in_place(&mut slice, fetch_start);
        assert_eq!(slice, plain);

        // 跨越 moov 尾部与 mdat 头的输出区间：mdat 头不参与解密，样本被正确解密
        let out_start = offset as i64 + ctx.delta;
        let final_len = ctx.header_out.len() as i64;
        // 输出样本起点 = 解密后的 header 长度 + 8 字节 mdat 头
        assert_eq!(out_start, final_len + 8);
        assert_eq!(ctx.initial_tail.len(), 4);
    }

    #[test]
    fn rejects_bad_key_and_missing_moov() {
        assert!(parse_content_key("zz").is_none());
        assert!(parse_content_key(&"ab".repeat(16)).is_some());
        let key = [0u8; 16];
        assert!(decrypt_mp4_buffer(b"not an mp4 file".to_vec(), &key).is_err());
        match create_streaming_mp4_decryptor(b"short", 10, &key) {
            StreamingCreate::Fallback => {}
            _ => panic!("expected Fallback"),
        }
    }
}
