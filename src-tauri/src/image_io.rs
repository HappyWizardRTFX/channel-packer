use crate::project::{Format, Info, Layout};
use anyhow::{bail, Context, Result};
use fast_image_resize::{
    images::{TypedImage, TypedImageRef},
    pixels::F32,
    FilterType, ResizeAlg, ResizeOptions, Resizer,
};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader};
use std::fs::File;
use std::io::{BufReader, Cursor, Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::Arc;
use tiff::{
    decoder::DecodingResult,
    tags::{ExtraSamples, Tag},
    ColorType,
};

#[path = "dds_texture.rs"]
mod dds_texture;
#[path = "extra_formats.rs"]
mod extra_formats;
#[path = "psd_composite.rs"]
mod psd_composite;
#[path = "tga.rs"]
mod tga;

pub type Extent = (u32, u32);

#[derive(Clone, Debug)]
pub enum Plane {
    Constant(f32),
    Samples(Arc<[f32]>),
}

impl Plane {
    pub fn value(&self, index: usize) -> f32 {
        match self {
            Self::Constant(value) => *value,
            Self::Samples(samples) => samples[index],
        }
    }

    pub fn samples(samples: Vec<f32>) -> Self {
        Self::Samples(samples.into())
    }

    pub fn bytes(&self) -> usize {
        match self {
            Self::Constant(_) => 0,
            Self::Samples(samples) => samples.len() * 4,
        }
    }
}

#[derive(Clone, Debug)]
pub struct ImageData {
    pub info: Info,
    pub planes: [Plane; 4],
}

impl ImageData {
    pub fn extent(&self) -> Extent {
        (self.info.width, self.info.height)
    }
}

pub fn count((w, h): Extent) -> Result<usize> {
    let count = u64::from(w) * u64::from(h);
    if count == 0 || count > 8192 * 8192 {
        bail!("Unsupported image dimensions {w} × {h} (maximum 64 Mi pixels)");
    }
    Ok(count as usize)
}

fn make_info(
    (width, height): Extent,
    bit_depth: u8,
    format: &str,
    gray: bool,
    alpha: bool,
) -> Info {
    let layout = match (gray, alpha) {
        (true, false) => Layout::GRAY,
        (true, true) => Layout::GRAYA,
        (false, false) => Layout::RGB,
        (false, true) => Layout::RGBA,
    };
    Info {
        width,
        height,
        bit_depth,
        layout,
        format: format.into(),
    }
}

fn from_samples(
    info: Info,
    stride: usize,
    alpha: Option<usize>,
    associated: bool,
    sample: impl Fn(usize) -> f32,
) -> Result<ImageData> {
    let count = count((info.width, info.height))?;
    let gray = matches!(info.layout, Layout::GRAY | Layout::GRAYA);
    let alpha_plane = alpha
        .map(|channel| Plane::samples((0..count).map(|p| sample(p * stride + channel)).collect()))
        .unwrap_or(Plane::Constant(1.0));
    let color = |channel: usize| {
        Plane::samples(
            (0..count)
                .map(|p| {
                    let v = sample(p * stride + channel);
                    if !associated {
                        return v;
                    }
                    let a = alpha_plane.value(p);
                    if a > 0.0 {
                        v / a
                    } else {
                        0.0
                    }
                })
                .collect(),
        )
    };
    let red = color(0);
    let green = if gray { red.clone() } else { color(1) };
    let blue = if gray { red.clone() } else { color(2) };
    Ok(ImageData {
        info,
        planes: [red, green, blue, alpha_plane],
    })
}

fn decode_common(path: &Path, format: ImageFormat, name: &str) -> Result<ImageData> {
    let decoder =
        ImageReader::with_format(BufReader::new(File::open(path)?), format).into_decoder()?;
    decode_pixels(decoder, name)
}

fn decode_dib(path: &Path) -> Result<ImageData> {
    use image::codecs::bmp::BmpDecoder;

    let mut reader = BufReader::new(File::open(path)?);
    let mut header = [0; 36];
    reader.read_exact(&mut header[..4])?;
    if header.starts_with(b"BM") {
        return decode_common(path, ImageFormat::Bmp, "DIB");
    }
    let header_size = u32::from_le_bytes(header[..4].try_into()?);
    if matches!(header_size, 108 | 124) {
        reader.read_exact(&mut header[4..])?;
        let compression = u32::from_le_bytes(header[16..20].try_into()?);
        if compression == 3 {
            // Supply the offset explicitly for packed V4/V5 data. Their
            // channel masks are already part of the DIB header.
            let (width, height) = (
                i32::from_le_bytes(header[4..8].try_into()?),
                i32::from_le_bytes(header[8..12].try_into()?),
            );
            count((width.try_into()?, height.unsigned_abs()))?;
            let colors = u32::from_le_bytes(header[32..36].try_into()?);
            let bitmap_offset = 14 + u64::from(header_size) + u64::from(colors) * 4;
            let file_size = reader.get_ref().metadata()?.len();
            const MAX_DIB_BYTES: u64 = 512 * 1024 * 1024;
            if file_size > MAX_DIB_BYTES || bitmap_offset >= file_size + 14 {
                bail!("Invalid packed bitmap size");
            }
            reader.rewind()?;
            let mut bitmap = vec![0; 14];
            reader.take(file_size).read_to_end(&mut bitmap)?;
            let bitmap_size = u32::try_from(bitmap.len())?;
            bitmap[..2].copy_from_slice(b"BM");
            bitmap[2..6].copy_from_slice(&bitmap_size.to_le_bytes());
            bitmap[10..14].copy_from_slice(&u32::try_from(bitmap_offset)?.to_le_bytes());
            return decode_pixels(BmpDecoder::new(Cursor::new(bitmap))?, "DIB");
        }
    }
    reader.rewind()?;
    decode_pixels(BmpDecoder::new_without_file_header(reader)?, "DIB")
}

fn decode_pixels(decoder: impl ImageDecoder, name: &str) -> Result<ImageData> {
    let extent = decoder.dimensions();
    count(extent)?;
    let pixels = DynamicImage::from_decoder(decoder)?;
    macro_rules! read {
        ($image:expr, $bits:expr, $gray:expr, $alpha:expr, $stride:expr, $scale:expr) => {{
            let info = make_info(extent, $bits, name, $gray, $alpha.is_some());
            let pixels = $image.into_raw();
            from_samples(info, $stride, $alpha, false, |i| pixels[i] as f32 / $scale)
        }};
    }
    match pixels {
        DynamicImage::ImageLuma8(p) => read!(p, 8, true, None::<usize>, 1, 255.0),
        DynamicImage::ImageLumaA8(p) => read!(p, 8, true, Some(1usize), 2, 255.0),
        DynamicImage::ImageRgb8(p) => read!(p, 8, false, None::<usize>, 3, 255.0),
        DynamicImage::ImageRgba8(p) => read!(p, 8, false, Some(3usize), 4, 255.0),
        DynamicImage::ImageLuma16(p) => read!(p, 16, true, None::<usize>, 1, 65535.0),
        DynamicImage::ImageLumaA16(p) => read!(p, 16, true, Some(1usize), 2, 65535.0),
        DynamicImage::ImageRgb16(p) => read!(p, 16, false, None::<usize>, 3, 65535.0),
        DynamicImage::ImageRgba16(p) => read!(p, 16, false, Some(3usize), 4, 65535.0),
        DynamicImage::ImageRgb32F(p) => read!(p, 32, false, None::<usize>, 3, 1.0),
        DynamicImage::ImageRgba32F(p) => read!(p, 32, false, Some(3usize), 4, 1.0),
        _ => bail!("Unsupported {name} sample layout"),
    }
}

fn decode_tiff(path: &Path) -> Result<ImageData> {
    let mut limits = tiff::decoder::Limits::default();
    limits.decoding_buffer_size = 512 * 1024 * 1024;
    let mut reader =
        tiff::decoder::Decoder::new(BufReader::new(File::open(path)?))?.with_limits(limits);
    let extent = reader.dimensions()?;
    let pixel_count = count(extent)?;
    let color = reader.colortype()?;
    let bits = color.bit_depth();
    let extras = reader.find_tag_unsigned_vec::<u16>(Tag::ExtraSamples)?;
    let photometric = reader
        .find_tag_unsigned::<u16>(Tag::PhotometricInterpretation)?
        .unwrap_or(1);
    let (gray, stride) = match color {
        ColorType::Gray(_) | ColorType::GrayA(_) | ColorType::RGB(_) | ColorType::RGBA(_) => (
            matches!(color, ColorType::Gray(_) | ColorType::GrayA(_)),
            color.num_samples() as usize,
        ),
        ColorType::Multiband { num_samples, .. } if photometric <= 1 => {
            (true, num_samples as usize)
        }
        _ => bail!("TIFF must have grayscale or RGB samples"),
    };
    let base_channels = if gray { 1 } else { 3 };
    let stride = reader
        .find_tag_unsigned::<u16>(Tag::SamplesPerPixel)?
        .map(usize::from)
        .unwrap_or(stride);
    let tagged_alpha = extras
        .as_ref()
        .and_then(|tags| tags.iter().position(|&tag| matches!(tag, 1 | 2)));
    let alpha = tagged_alpha.map(|index| base_channels + index).or_else(|| {
        if extras.is_none() && stride == base_channels + 1 {
            Some(base_channels)
        } else {
            None
        }
    });
    if stride < base_channels || alpha.is_some_and(|i| i >= stride) {
        bail!("Invalid TIFF alpha layout");
    }
    let associated = tagged_alpha.is_some_and(|index| extras.as_ref().unwrap()[index] == 1);
    let info = make_info(
        extent,
        match bits {
            0..=8 => 8,
            9..=16 => 16,
            _ => 32,
        },
        "TIFF",
        gray,
        alpha.is_some(),
    );
    let planar = reader.find_tag_unsigned::<u16>(Tag::PlanarConfiguration)? == Some(2);
    let index = |i: usize| {
        if planar {
            (i % stride) * pixel_count + i / stride
        } else {
            i
        }
    };
    let expected = pixel_count * stride;
    macro_rules! samples {
        ($samples:ident, $convert:expr) => {{
            if $samples.len() != expected {
                bail!("Unexpected TIFF sample count");
            }
            from_samples(info, stride, alpha, associated, |i| {
                $convert($samples[index(i)])
            })
        }};
    }
    let mut buffer = DecodingResult::U8(Vec::new());
    reader.read_image_to_buffer(&mut buffer)?;
    match buffer {
        DecodingResult::U8(p) if bits < 8 && stride == 1 => {
            let width = extent.0 as usize;
            if !matches!(bits, 1 | 2 | 4) {
                bail!("Unsupported packed TIFF depth");
            }
            let row = (width * bits as usize).div_ceil(8);
            if p.len() != row * extent.1 as usize {
                bail!("Unexpected packed TIFF size");
            }
            let mask = (1_u8 << bits) - 1;
            from_samples(info, 1, None, false, |i| {
                let x = i % width * bits as usize;
                f32::from((p[i / width * row + x / 8] >> (8 - bits as usize - x % 8)) & mask)
                    / f32::from(mask)
            })
        }
        DecodingResult::U8(p) => samples!(p, |x: u8| x as f32 / 255.0),
        DecodingResult::U16(p) => samples!(p, |x: u16| x as f32 / 65535.0),
        DecodingResult::U32(p) => samples!(p, |x: u32| (x as f64 / u32::MAX as f64) as f32),
        DecodingResult::F16(p) => samples!(p, |x: exr::prelude::f16| x.to_f32()),
        DecodingResult::F32(p) => samples!(p, |x| x),
        DecodingResult::F64(p) => samples!(p, |x| x as f32),
        _ => bail!("Unsupported TIFF sample type"),
    }
}

fn decode_exr(path: &Path) -> Result<ImageData> {
    use exr::prelude::*;
    let metadata = MetaData::read_from_file(path, false)?;
    for header in &metadata.headers {
        count((
            header.layer_size.0.try_into()?,
            header.layer_size.1.try_into()?,
        ))?;
        if header.channels.list.len() > 64 {
            bail!("EXR layer exceeds 64 channels");
        }
    }
    let image = read()
        .no_deep_data()
        .largest_resolution_level()
        .all_channels()
        .first_valid_layer()
        .all_attributes()
        .from_file(path)?;
    let layer = image.layer_data;
    let extent = (layer.size.0.try_into()?, layer.size.1.try_into()?);
    let length = count(extent)?;
    let channels = &layer.channel_data.list;
    let channel = |name| channels.iter().find(|c| c.name.eq(name));
    let plane = |c: &AnyChannel<FlatSamples>| -> anyhow::Result<Plane> {
        if c.sampling != Vec2(1, 1) || c.sample_data.len() != length {
            bail!("Subsampled EXR channels are unsupported");
        }
        Ok(Plane::samples(c.sample_data.values_as_f32().collect()))
    };
    let gray = channel("R").is_none() && channel("G").is_none() && channel("B").is_none();
    let [red, green, blue] = if gray {
        let y =
            plane(channel("Y").context("EXR has no RGB or Y channels in the first image layer")?)?;
        [y.clone(), y.clone(), y]
    } else {
        let resolved = |name| {
            channel(name)
                .map(plane)
                .transpose()
                .map(|p| p.unwrap_or(Plane::Constant(0.0)))
        };
        [resolved("R")?, resolved("G")?, resolved("B")?]
    };
    let alpha = channel("A")
        .map(plane)
        .transpose()?
        .unwrap_or(Plane::Constant(1.0));
    let depth = if channels
        .iter()
        .all(|c| matches!(c.sample_data, FlatSamples::F16(_)))
    {
        16
    } else {
        32
    };
    Ok(ImageData {
        info: make_info(extent, depth, "EXR", gray, channel("A").is_some()),
        planes: [red, green, blue, alpha],
    })
}

pub fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
}

#[derive(serde::Deserialize)]
struct ImportFormat {
    id: String,
    extensions: Vec<String>,
}

type Decoder = fn(&Path) -> Result<ImageData>;

fn import_decoder(id: &str) -> Decoder {
    match id {
        "png" => |path| decode_common(path, ImageFormat::Png, "PNG"),
        "jpeg" => |path| decode_common(path, ImageFormat::Jpeg, "JPEG"),
        "tga" => tga::decode,
        "tiff" => decode_tiff,
        "exr" => decode_exr,
        "psd" => psd_composite::decode,
        "dds" => dds_texture::decode,
        "webp" => |path| decode_common(path, ImageFormat::WebP, "WebP"),
        "bmp" => |path| decode_common(path, ImageFormat::Bmp, "BMP"),
        "dib" => decode_dib,
        "gif" => |path| decode_common(path, ImageFormat::Gif, "GIF"),
        "ico" => |path| decode_common(path, ImageFormat::Ico, "ICO"),
        "hdr" => |path| decode_common(path, ImageFormat::Hdr, "HDR"),
        "pnm" => |path| decode_common(path, ImageFormat::Pnm, "PNM"),
        "qoi" => |path| decode_common(path, ImageFormat::Qoi, "QOI"),
        "farbfeld" => |path| decode_common(path, ImageFormat::Farbfeld, "Farbfeld"),
        "svg" => extra_formats::decode_svg,
        "system" => extra_formats::decode_system,
        _ => panic!("Unknown import format {id}"),
    }
}

fn decoder(path: &Path) -> Option<Decoder> {
    static DECODERS: std::sync::LazyLock<std::collections::HashMap<String, Decoder>> =
        std::sync::LazyLock::new(|| {
            let formats: Vec<ImportFormat> =
                serde_json::from_str(include_str!("../../src/assets/import-formats.json"))
                    .expect("valid import format registry");
            formats
                .into_iter()
                .flat_map(|format| {
                    let decode = import_decoder(&format.id);
                    format.extensions.into_iter().map(move |ext| (ext, decode))
                })
                .collect()
        });
    DECODERS.get(&extension(path)).copied()
}

pub fn supported(path: &Path) -> bool {
    decoder(path).is_some()
}

pub fn decode(path: &Path) -> Result<ImageData> {
    let decode = decoder(path)
        .with_context(|| format!("Unsupported image extension: {}", path.display()))?;
    decode(path).with_context(|| format!("Cannot decode {}", path.display()))
}

pub fn resize(plane: &Plane, from: Extent, to: Extent, repeat: [bool; 2]) -> Result<Plane> {
    if from == to {
        return Ok(plane.clone());
    }
    let Plane::Samples(samples) = plane else {
        return Ok(plane.clone());
    };
    // Let the Lanczos3 kernel read the opposite edge when resizing a tile.
    // Its support grows with the reduction ratio. Crop back to the original
    // texel centers so the texture keeps precisely the same period.
    let padding = |source: u32, target: u32, wraps: bool| {
        if wraps && source > 1 && source != target {
            (3 * source).div_ceil(target).max(3)
        } else {
            0
        }
    };
    let padx = padding(from.0, to.0, repeat[0]);
    let pady = padding(from.1, to.1, repeat[1]);
    let (width, height) = (from.0 + 2 * padx, from.1 + 2 * pady);
    let mut wrapped = Vec::new();
    let source = if padx == 0 && pady == 0 {
        samples.as_ref()
    } else {
        wrapped
            .try_reserve_exact(width as usize * height as usize)
            .context("Not enough memory to resize the repeating texture")?;
        let w = from.0 as usize;
        let pad = padx as usize;
        for y in 0..height {
            let start = ((y + from.1 - pady % from.1) % from.1) as usize * w;
            let row = &samples[start..start + w];
            wrapped.extend((0..pad).map(|x| row[(x + w - pad % w) % w]));
            wrapped.extend_from_slice(row);
            wrapped.extend((0..pad).map(|x| row[x % w]));
        }
        wrapped.as_slice()
    };
    let src = TypedImageRef::<F32>::new(width, height, bytemuck::cast_slice(source))?;
    let mut dst = TypedImage::<F32>::new(to.0, to.1);
    let options = ResizeOptions::new()
        .crop(padx.into(), pady.into(), from.0.into(), from.1.into())
        .resize_alg(ResizeAlg::Convolution(FilterType::Lanczos3))
        .use_alpha(false);
    Resizer::new().resize_typed(&src, &mut dst, &options)?;
    Ok(Plane::Samples(Arc::from(bytemuck::cast_slice(
        dst.pixels(),
    ))))
}

pub fn fit((width, height): Extent, limit: u32) -> Extent {
    let divisor = width.max(height);
    if divisor <= limit {
        return (width, height);
    }
    let scale = |v| (v as f64 * limit as f64 / divisor as f64).round().max(1.0) as u32;
    (scale(width), scale(height))
}

pub fn quantize(value: f32, maximum: u32) -> u32 {
    (value.clamp(0.0, 1.0) * maximum as f32).round() as u32
}

pub struct Proxy {
    pub extent: Extent,
    pub range: [[f32; 2]; 4],
    pub bytes: Vec<u8>,
}

pub fn proxy(image: &ImageData, limit: u32, preserve_range: bool) -> Result<Proxy> {
    let extent = fit(image.extent(), limit);
    let planes: Vec<_> = image
        .planes
        .iter()
        .map(|plane| resize(plane, image.extent(), extent, [false; 2]))
        .collect::<Result<_>>()?;
    let length = count(extent)?;
    let range = std::array::from_fn(|c| {
        if !preserve_range {
            return [0.0, 1.0];
        }
        // Keep ordinary masks in [0,1] and record HDR range for shader reconstruction.
        let (low, high) = (0..length)
            .map(|p| planes[c].value(p))
            .filter(|v| v.is_finite())
            .fold((0.0_f32, 1.0_f32), |(low, high), v| {
                (low.min(v), high.max(v))
            });
        [low, high]
    });
    let mut bytes = Vec::with_capacity(length * 4);
    for p in 0..length {
        for c in 0..4 {
            let [low, high] = range[c];
            let encoded = (f64::from(planes[c].value(p)) - f64::from(low))
                / (f64::from(high) - f64::from(low));
            bytes.push(quantize(encoded as f32, 255) as u8);
        }
    }
    Ok(Proxy {
        extent,
        range,
        bytes,
    })
}

pub fn encode(
    format: Format,
    depth: u8,
    quality: u8,
    associated: bool,
    extent: Extent,
    pixels: &[[f32; 4]],
) -> Result<Vec<u8>> {
    let (width, height) = extent;
    if pixels.len() != count(extent)? || !format.supports_depth(depth) {
        bail!("Invalid image dimensions or bit depth");
    }
    let mut bytes = Vec::new();
    let rgba8 = || {
        pixels
            .iter()
            .flatten()
            .map(|&v| quantize(v, 255) as u8)
            .collect::<Vec<_>>()
    };
    let rgba16 = || {
        pixels
            .iter()
            .flatten()
            .map(|&v| quantize(v, 65535) as u16)
            .collect::<Vec<_>>()
    };
    match format {
        Format::Png => {
            let mut encoder = png::Encoder::new(&mut bytes, width, height);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(if depth == 8 {
                png::BitDepth::Eight
            } else {
                png::BitDepth::Sixteen
            });
            encoder.set_compression(png::Compression::Balanced);
            encoder.set_deflate_compression(png::DeflateCompression::Level(6));
            let payload = if depth == 8 {
                rgba8()
            } else {
                rgba16().into_iter().flat_map(u16::to_be_bytes).collect()
            };
            encoder.write_header()?.write_image_data(&payload)?;
        }
        Format::Tga => return tga::encode(extent, pixels, associated),
        Format::Tif => {
            use tiff::encoder::{colortype, Compression, TiffEncoder};
            let mut encoder =
                TiffEncoder::new(Cursor::new(&mut bytes))?.with_compression(Compression::Lzw);
            let extra = [if associated {
                ExtraSamples::AssociatedAlpha
            } else {
                ExtraSamples::UnassociatedAlpha
            }];
            if depth == 8 {
                let mut image = encoder.new_image::<colortype::RGB8>(width, height)?;
                image.extra_samples(&extra)?;
                image.write_data(&rgba8())?;
            } else {
                let mut image = encoder.new_image::<colortype::RGB16>(width, height)?;
                image.extra_samples(&extra)?;
                image.write_data(&rgba16())?;
            }
        }
        Format::Jpg => {
            use jpeg_encoder::{ColorType, Encoder, SamplingFactor};
            if !matches!(quality, 80 | 90 | 95) {
                bail!("Invalid JPEG quality");
            }
            let mut encoder = Encoder::new(&mut bytes, quality);
            if quality == 95 {
                encoder.set_sampling_factor(SamplingFactor::F_1_1);
            }
            let rgb: Vec<_> = pixels
                .iter()
                .flat_map(|p| p[..3].iter().map(|&v| quantize(v, 255) as u8))
                .collect();
            encoder.encode(&rgb, width.try_into()?, height.try_into()?, ColorType::Rgb)?;
        }
        Format::Exr => {
            use exr::prelude::*;
            let at = |position: Vec2<usize>| pixels[position.y() * width as usize + position.x()];
            let size = (width as usize, height as usize);
            let options = Encoding::SMALL_LOSSLESS;
            let name = LayerAttributes::named("Packed");
            if depth == 16 {
                let layer = Layer::new(
                    size,
                    name,
                    options,
                    SpecificChannels::rgba(|position| {
                        let [r, g, b, a] = at(position).map(f16::from_f32);
                        (r, g, b, a)
                    }),
                );
                Image::from_layer(layer)
                    .write()
                    .to_buffered(Cursor::new(&mut bytes))?;
            } else {
                let layer = Layer::new(
                    size,
                    name,
                    options,
                    SpecificChannels::rgba(|position| {
                        let [r, g, b, a] = at(position);
                        (r, g, b, a)
                    }),
                );
                Image::from_layer(layer)
                    .write()
                    .to_buffered(Cursor::new(&mut bytes))?;
            }
        }
    }
    Ok(bytes)
}
