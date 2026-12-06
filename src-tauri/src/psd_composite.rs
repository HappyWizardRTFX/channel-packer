use super::*;
use psd::{ColorMode, PsdChannelCompression, PsdDepth};

fn word(file: &mut impl Read) -> Result<u16> {
    let mut bytes = [0; 2];
    file.read_exact(&mut bytes)?;
    Ok(u16::from_be_bytes(bytes))
}

fn unpack_row(source: &[u8], row: &mut [u8]) -> Result<()> {
    let (mut input, mut output) = (0, 0);
    while input < source.len() && output < row.len() {
        let code = source[input] as i8;
        input += 1;
        if code == -128 {
            continue;
        }
        let amount = if code < 0 {
            (1_i16 - i16::from(code)) as usize
        } else {
            code as usize + 1
        };
        let dest = row
            .get_mut(output..output + amount)
            .context("Invalid PSD run length")?;
        if code < 0 {
            dest.fill(*source.get(input).context("Truncated PSD run")?);
            input += 1;
        } else {
            dest.copy_from_slice(
                source
                    .get(input..input + amount)
                    .context("Truncated PSD literal")?,
            );
            input += amount;
        }
        output += amount;
    }
    if output != row.len() {
        bail!("Truncated PSD scanline");
    }
    Ok(())
}

fn undo_prediction(data: &mut [u8], row_bytes: usize, depth: PsdDepth) {
    for row in data.chunks_exact_mut(row_bytes) {
        if depth == PsdDepth::Sixteen {
            let mut previous = 0_u16;
            for sample in row.chunks_exact_mut(2) {
                previous = previous.wrapping_add(u16::from_be_bytes([sample[0], sample[1]]));
                sample.copy_from_slice(&previous.to_be_bytes());
            }
        } else {
            for i in 1..row.len() {
                row[i] = row[i].wrapping_add(row[i - 1]);
            }
        }
    }
}

pub fn decode(path: &Path) -> Result<ImageData> {
    // The psd crate supplies format discriminants. Read just the composite section because its
    // RGBA accessor converts higher-precision samples to bytes and parses the layer stack.
    let mut file = BufReader::new(File::open(path)?);
    let mut header = [0; 26];
    file.read_exact(&mut header)?;
    if &header[..6] != b"8BPS\0\x01" {
        bail!("Expected a PSD version 1 file");
    }
    let samples = usize::from(u16::from_be_bytes(header[12..14].try_into()?));
    let extent = (
        u32::from_be_bytes(header[18..22].try_into()?),
        u32::from_be_bytes(header[14..18].try_into()?),
    );
    let length = count(extent)?;
    let bits = u8::try_from(u16::from_be_bytes(header[22..24].try_into()?))?;
    let depth = PsdDepth::new(bits).context("Unsupported PSD sample depth")?;
    let mode = ColorMode::new(u8::try_from(u16::from_be_bytes(
        header[24..26].try_into()?,
    ))?);
    let gray = matches!(mode, Some(ColorMode::Grayscale | ColorMode::Bitmap));
    if !gray && mode != Some(ColorMode::Rgb) {
        bail!("PSD must have a grayscale or RGB composite");
    }
    let base = if gray { 1 } else { 3 };
    if samples < base || samples > 56 {
        bail!("Invalid PSD composite channel count");
    }
    for _ in 0..3 {
        let mut size = [0; 4];
        file.read_exact(&mut size)?;
        file.seek(SeekFrom::Current(i64::from(u32::from_be_bytes(size))))?;
    }
    let compression =
        PsdChannelCompression::new(word(&mut file)?).context("Unknown PSD compression")?;
    let row_bytes = (extent.0 as usize * usize::from(bits)).div_ceil(8);
    let plane_bytes = row_bytes * extent.1 as usize;
    let used = samples.min(base + 1);
    let mut data = vec![0; plane_bytes * used];
    match compression {
        PsdChannelCompression::RawData => file.read_exact(&mut data)?,
        PsdChannelCompression::RleCompressed => {
            let rows = extent.1 as usize * samples;
            let sizes = (0..rows)
                .map(|_| word(&mut file))
                .collect::<Result<Vec<_>>>()?;
            let mut buffer = Vec::new();
            for (row, size) in data.chunks_exact_mut(row_bytes).zip(sizes) {
                buffer.resize(usize::from(size), 0);
                file.read_exact(&mut buffer)?;
                unpack_row(&buffer, row)?;
            }
        }
        PsdChannelCompression::ZipWithoutPrediction | PsdChannelCompression::ZipWithPrediction => {
            flate2::read::ZlibDecoder::new(file).read_exact(&mut data)?;
            if matches!(compression, PsdChannelCompression::ZipWithPrediction) {
                undo_prediction(&mut data, row_bytes, depth);
            }
        }
    }
    let alpha = (used > base).then_some(base);
    let shuffled = bits == 32 && matches!(compression, PsdChannelCompression::ZipWithPrediction);
    let info = make_info(extent, bits.max(8), "PSD", gray, alpha.is_some());
    from_samples(info, used, alpha, false, |index| {
        let pixel = index / used;
        debug_assert!(pixel < length);
        let x = pixel % extent.0 as usize;
        let y = pixel / extent.0 as usize;
        let row = index % used * plane_bytes + y * row_bytes;
        match depth {
            PsdDepth::One => 1.0 - f32::from((data[row + x / 8] >> (7 - x % 8)) & 1),
            PsdDepth::Eight => f32::from(data[row + x]) / 255.0,
            PsdDepth::Sixteen => {
                f32::from(u16::from_be_bytes([
                    data[row + 2 * x],
                    data[row + 2 * x + 1],
                ])) / 65535.0
            }
            PsdDepth::ThirtyTwo => {
                let bytes = std::array::from_fn(|i| {
                    if shuffled {
                        data[row + i * extent.0 as usize + x]
                    } else {
                        data[row + 4 * x + i]
                    }
                });
                f32::from_be_bytes(bytes)
            }
        }
    })
}
