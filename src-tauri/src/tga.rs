use super::*;

pub fn decode(path: &Path) -> Result<ImageData> {
    let mut file = BufReader::new(File::open(path)?);
    let mut header = [0; 18];
    file.read_exact(&mut header)?;
    let word = |i| u16::from_le_bytes([header[i], header[i + 1]]);
    let extent = (u32::from(word(12)), u32::from(word(14)));
    let length = count(extent)?;
    let kind = header[2];
    let gray = matches!(kind, 3 | 11);
    let indexed = matches!(kind, 1 | 9);
    let rle = matches!(kind, 9..=11);
    if !matches!(kind, 1..=3 | 9..=11) || header[17] & 0xC0 != 0 {
        bail!("Unsupported TGA image type");
    }
    let depth = if indexed { header[7] } else { header[16] };
    let attribute_bits = header[17] & 0x0F;
    let end = file.seek(SeekFrom::End(0))?;
    let mut attribute_type = None;
    if end >= 26 {
        file.seek(SeekFrom::End(-26))?;
        let mut footer = [0; 26];
        file.read_exact(&mut footer)?;
        if &footer[8..] == b"TRUEVISION-XFILE.\0" {
            let offset = u64::from(u32::from_le_bytes(footer[..4].try_into()?));
            if offset > 0 && offset + 495 <= end - 26 {
                file.seek(SeekFrom::Start(offset + 494))?;
                let mut value = [0];
                file.read_exact(&mut value)?;
                attribute_type = Some(value[0]);
            }
        }
    }
    let has_alpha = matches!((gray, depth), (true, 16) | (false, 16 | 32))
        && attribute_type.map_or(attribute_bits > 0, |value| matches!(value, 2..=4));
    let associated = attribute_type == Some(4) && has_alpha;
    file.seek(SeekFrom::Start(18 + u64::from(header[0])))?;
    let entry_size = usize::from(depth.div_ceil(8));
    let pixel_size = usize::from(header[16].div_ceil(8));
    if header[1] > 1
        || (indexed && (header[1] != 1 || !matches!(pixel_size, 1 | 2)))
        || (gray && !matches!(depth, 8 | 16))
        || (!gray && !matches!(depth, 15 | 16 | 24 | 32))
    {
        bail!("Unsupported TGA pixel layout");
    }
    let mut palette = if header[1] == 1 {
        vec![0; usize::from(word(5)) * usize::from(header[7].div_ceil(8))]
    } else {
        Vec::new()
    };
    file.read_exact(&mut palette)?;
    let mut pixels = vec![[0u8; 4]; length];
    let (width, height) = (extent.0 as usize, extent.1 as usize);
    let to_color = |p: &[u8]| -> [u8; 4] {
        if gray {
            return [p[0], p[0], p[0], if has_alpha { p[1] } else { 255 }];
        }
        if depth <= 16 {
            let value = u16::from_le_bytes([p[0], p[1]]);
            let expand = |v: u16| ((v << 3) | (v >> 2)) as u8;
            return [
                expand((value >> 10) & 31),
                expand((value >> 5) & 31),
                expand(value & 31),
                if has_alpha && value & 0x8000 == 0 {
                    0
                } else {
                    255
                },
            ];
        }
        [p[2], p[1], p[0], if has_alpha { p[3] } else { 255 }]
    };
    let read_pixel = |file: &mut BufReader<File>| -> Result<[u8; 4]> {
        let mut bytes = [0; 4];
        file.read_exact(&mut bytes[..pixel_size])?;
        if !indexed {
            return Ok(to_color(&bytes));
        }
        let index = usize::from(u16::from_le_bytes([bytes[0], bytes[1]]));
        let index = index
            .checked_sub(usize::from(word(3)))
            .context("Invalid TGA palette index")?
            * entry_size;
        Ok(to_color(
            palette
                .get(index..index + entry_size)
                .context("Invalid TGA palette index")?,
        ))
    };
    let mut current = 0;
    // Decode packets in file order, then map either origin flag to top-left coordinates.
    while current < length {
        let (amount, repeated) = if rle {
            let mut packet = [0];
            file.read_exact(&mut packet)?;
            (usize::from(packet[0] & 0x7f) + 1, packet[0] & 0x80 != 0)
        } else {
            (length - current, false)
        };
        if amount > length - current {
            bail!("TGA packet exceeds image dimensions");
        }
        let repeated_pixel = if repeated {
            Some(read_pixel(&mut file)?)
        } else {
            None
        };
        for index in current..current + amount {
            let mut x = index % width;
            let mut y = index / width;
            if header[17] & 0x10 != 0 {
                x = width - 1 - x;
            }
            if header[17] & 0x20 == 0 {
                y = height - 1 - y;
            }
            pixels[y * width + x] = if let Some(pixel) = repeated_pixel {
                pixel
            } else {
                read_pixel(&mut file)?
            };
        }
        current += amount;
    }
    from_samples(
        make_info(extent, 8, "TGA", gray, has_alpha),
        4,
        has_alpha.then_some(3),
        associated,
        |i| f32::from(pixels[i / 4][i % 4]) / 255.0,
    )
}

pub fn encode((width, height): Extent, pixels: &[[f32; 4]], associated: bool) -> Result<Vec<u8>> {
    let mut bytes = vec![0; 18];
    bytes[2] = 2;
    bytes[12..14].copy_from_slice(&u16::try_from(width)?.to_le_bytes());
    bytes[14..16].copy_from_slice(&u16::try_from(height)?.to_le_bytes());
    bytes[16] = 32;
    bytes[17] = 8; // Eight alpha bits and bottom-left origin.
    bytes.reserve(pixels.len() * 4 + 521);
    for row in pixels.chunks_exact(width as usize).rev() {
        for &[r, g, b, a] in row {
            bytes.extend([b, g, r, a].map(|v| quantize(v, 255) as u8));
        }
    }
    let offset = u32::try_from(bytes.len())?;
    bytes.extend(495u16.to_le_bytes());
    bytes.resize(bytes.len() + 492, 0);
    bytes.push(if associated { 4 } else { 3 });
    bytes.extend(offset.to_le_bytes());
    bytes.extend(0u32.to_le_bytes());
    bytes.extend(b"TRUEVISION-XFILE.\0");
    Ok(bytes)
}
