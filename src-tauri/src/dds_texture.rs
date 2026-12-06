use super::{count, from_samples, make_info, ImageData, Plane};
use anyhow::{bail, Context, Result};
use dds::header::{
    AlphaMode, DdsFlags, Header, ParseOptions, PixelFormatFlags, RawHeader, ResourceDimension,
};
use dds::{Channels, ColorFormat, Decoder, Format, ImageViewMut, PixelInfo, Precision, Size};
use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::Path;

fn read_bc3(
    decoder: Decoder<BufReader<File>>,
    samples: &mut [u8],
    size: Size,
    color: ColorFormat,
    format: Format,
) -> Result<()> {
    let options = decoder.options.clone();
    let mut reader = decoder.into_reader();
    let row_len = color
        .buffer_size(Size::new(size.width, 1))
        .context("DDS row is too large")?;
    let compressed_len = size.width.div_ceil(4) as usize * 16;
    let mut blocks = Vec::new();
    blocks
        .try_reserve_exact(compressed_len)
        .context("Not enough memory to decode a DDS block row")?;
    blocks.resize(compressed_len, 0);
    for rows in samples.chunks_mut(row_len * 4) {
        reader.read_exact(&mut blocks)?;
        // dds 0.2 uses the BC1 selector rule in its BC3 decoder. BC3 always uses
        // four colors. Reorder equivalent color entries and keep the alpha bytes intact.
        for block in blocks.chunks_exact_mut(16) {
            let first = u16::from_le_bytes([block[8], block[9]]);
            let second = u16::from_le_bytes([block[10], block[11]]);
            match first.cmp(&second) {
                std::cmp::Ordering::Less => {
                    block[8..12].rotate_left(2);
                    for byte in &mut block[12..] {
                        *byte ^= 0x55;
                    }
                }
                std::cmp::Ordering::Equal => block[12..].fill(0),
                std::cmp::Ordering::Greater => {}
            }
        }
        let rows_size = Size::new(size.width, (rows.len() / row_len) as u32);
        let view = ImageViewMut::new(rows, rows_size, color).context("Invalid DDS block output")?;
        dds::decode(&mut blocks.as_slice(), view, format, &options)?;
    }
    Ok(())
}

pub fn decode(path: &Path) -> Result<ImageData> {
    let file = File::open(path)?;
    let file_size = file.metadata()?.len();
    let mut reader = BufReader::new(file);
    Header::read_magic(&mut reader)?;
    let raw = RawHeader::read(&mut reader)?;
    let header = Header::from_raw(&raw, &ParseOptions::default())?;
    let extent = (header.width(), header.height());
    let pixel_count = count(extent)?;
    if header.is_cube_map()
        || header.is_volume()
        || header.array_size() != 1
        || header
            .dx10()
            .is_some_and(|header| header.resource_dimension != ResourceDimension::Texture2D)
    {
        bail!("DDS must contain a single 2D texture. Select or extract a 2D image from the resource first.");
    }
    let alpha_mode = header.alpha_mode();
    let luminance =
        header.dx9().is_some() && raw.pixel_format.flags.contains(PixelFormatFlags::LUMINANCE);
    let luminance_alpha = luminance
        && raw
            .pixel_format
            .flags
            .contains(PixelFormatFlags::ALPHAPIXELS)
        && raw.pixel_format.a_bit_mask != 0;
    // Let the common plane decoder unpremultiply once, at f32 precision.
    let format = match Format::from_header(&header)? {
        Format::BC2_UNORM_PREMULTIPLIED_ALPHA => Format::BC2_UNORM,
        Format::BC3_UNORM_PREMULTIPLIED_ALPHA => Format::BC3_UNORM,
        format => format,
    };
    let padding = if let PixelInfo::Fixed { bytes_per_pixel } = format.into() {
        let packed = u64::from(extent.0) * u64::from(bytes_per_pixel);
        if raw.flags.contains(DdsFlags::PITCH) && raw.pitch_or_linear_size != 0 {
            u64::from(raw.pitch_or_linear_size)
                .checked_sub(packed)
                .context("Invalid DDS row pitch")?
        } else {
            0
        }
    } else {
        0
    };
    let offset = reader.stream_position()?;
    let mut decoder = Decoder::from_header_with(reader, header, format)?;
    let surface = decoder.surface_info().context("DDS has no base image")?;
    let required = padding
        .checked_mul(u64::from(extent.1 - 1))
        .and_then(|padding| surface.data_len().checked_add(padding))
        .context("DDS base level is too large")?;
    if file_size.saturating_sub(offset) < required {
        bail!("Truncated DDS base image");
    }

    let native = decoder.native_color();
    // The DDS library maps signed-normalized samples into [0,1] even for its f32 output.
    let signed = matches!(
        format,
        Format::R8_SNORM
            | Format::R8G8_SNORM
            | Format::R8G8B8A8_SNORM
            | Format::R16_SNORM
            | Format::R16G16_SNORM
            | Format::R16G16B16A16_SNORM
            | Format::BC4_SNORM
            | Format::BC5_SNORM
    );
    let precision = if signed {
        Precision::F32
    } else {
        native.precision
    };
    let color = ColorFormat::new(native.channels, precision);
    let size = decoder.main_size();
    let mut samples = Vec::new();
    let len = color
        .buffer_size(size)
        .context("DDS decoded image is too large")?;
    samples
        .try_reserve_exact(len)
        .context("Not enough memory to decode DDS")?;
    samples.resize(len, 0);
    if matches!(
        format,
        Format::BC3_UNORM | Format::BC3_UNORM_RXGB | Format::BC3_UNORM_NORMAL
    ) {
        read_bc3(decoder, &mut samples, size, color, format)?;
    } else if padding == 0 {
        decoder.read_surface(
            ImageViewMut::new(&mut samples, size, color).context("Invalid DDS output buffer")?,
        )?;
    } else {
        let options = decoder.options.clone();
        let mut reader = decoder.into_reader();
        let row_size = Size::new(extent.0, 1);
        let row_len = color
            .buffer_size(row_size)
            .context("DDS row is too large")?;
        for (index, row) in samples.chunks_exact_mut(row_len).enumerate() {
            if index != 0 {
                reader.seek(SeekFrom::Current(i64::try_from(padding)?))?;
            }
            dds::decode(
                &mut reader,
                ImageViewMut::new(row, row_size, color).context("Invalid DDS output row")?,
                format,
                &options,
            )?;
        }
    }

    let sample_bytes = usize::from(precision.size());
    let stride = usize::from(native.channels.count());
    let sample = |i: usize| {
        let start = i * sample_bytes;
        let bytes = &samples[start..start + sample_bytes];
        let value = match precision {
            Precision::U8 => f32::from(bytes[0]) / 255.0,
            Precision::U16 => f32::from(u16::from_ne_bytes([bytes[0], bytes[1]])) / 65535.0,
            Precision::F32 => f32::from_ne_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]),
        };
        if signed {
            value * 2.0 - 1.0
        } else {
            value
        }
    };
    let bit_depth = match format {
        Format::R16_FLOAT
        | Format::R16G16_FLOAT
        | Format::R16G16B16A16_FLOAT
        | Format::BC6H_UF16
        | Format::BC6H_SF16 => 16,
        _ => native.precision.size() * 8,
    };
    let alpha = if alpha_mode == AlphaMode::Opaque {
        None
    } else if luminance_alpha && stride > 1 {
        Some(1)
    } else if native.channels == Channels::Rgba {
        Some(3)
    } else if native.channels == Channels::Alpha {
        Some(0)
    } else {
        None
    };
    let info = make_info(extent, bit_depth, "DDS", luminance, alpha.is_some());
    let absent = || Plane::Constant(0.0);
    let plane = || Plane::samples((0..pixel_count).map(sample).collect());
    let opaque = Plane::Constant(1.0);
    match native.channels {
        Channels::Grayscale if !luminance => Ok(ImageData {
            info,
            planes: [plane(), absent(), absent(), opaque],
        }),
        Channels::Alpha => Ok(ImageData {
            info,
            planes: [
                absent(),
                absent(),
                absent(),
                if alpha.is_some() { plane() } else { opaque },
            ],
        }),
        _ => from_samples(
            info,
            stride,
            alpha,
            alpha_mode == AlphaMode::Premultiplied && alpha.is_some(),
            sample,
        ),
    }
}
