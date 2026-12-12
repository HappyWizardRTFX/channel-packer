use crate::image_io::{Extent, Plane};
use crate::project::{ShapeForm, ShapeSettings, UvSettings};
use std::f32::consts::{FRAC_PI_2, TAU};

fn center(pixel: usize, (width, height): Extent) -> [f32; 2] {
    [
        ((pixel % width as usize) as f32 + 0.5) / width as f32 - 0.5,
        ((pixel / width as usize) as f32 + 0.5) / height as f32 - 0.5,
    ]
}

fn circular_offset([x, y]: [f32; 2], (width, height): Extent) -> [f32; 2] {
    let edge = width.min(height) as f32;
    [x * (width as f32 / edge), y * (height as f32 / edge)]
}

fn radius([x, y]: [f32; 2]) -> f32 {
    2.0 * (x * x + y * y).sqrt()
}

fn axis(uv: f32, count: u32, repeat: bool) -> (usize, usize, f32) {
    let uv = if repeat { uv - uv.floor() } else { uv };
    let point = uv * count as f32 - 0.5;
    let low = point.floor();
    let index = |value: i64| {
        (if repeat {
            value.rem_euclid(i64::from(count))
        } else {
            value.clamp(0, i64::from(count) - 1)
        }) as usize
    };
    (index(low as i64), index(low as i64 + 1), point - low)
}

// Keep the same fractional weight on every texel, including both sides of
// the seam. Reconstructing UVs per pixel loses precision on odd-sized grids.
fn shifted_axis(pixel: u32, count: u32, offset: f32) -> (usize, usize, f32) {
    let shift = -offset * count as f32;
    let low = shift.floor();
    let first = (pixel as i64 + low as i64).rem_euclid(i64::from(count)) as usize;
    (first, (first + 1) % count as usize, shift - low)
}

fn mix(a: f32, b: f32, weight: f32) -> f32 {
    if weight == 0.0 || a == b {
        a
    } else {
        a * (1.0 - weight) + b * weight
    }
}

fn bilinear(
    plane: &Plane,
    width: u32,
    (x0, x1, dx): (usize, usize, f32),
    (y0, y1, dy): (usize, usize, f32),
) -> f32 {
    let pixel = |x, y| plane.value(y * width as usize + x);
    mix(
        mix(pixel(x0, y0), pixel(x1, y0), dx),
        mix(pixel(x0, y1), pixel(x1, y1), dx),
        dy,
    )
}

// A step across the destination tile is seamless without correction if it
// spans whole source periods. Otherwise crossfade only the outer 1/16.
fn edge_weight(position: f32, step: [f32; 2]) -> f32 {
    if position.abs() <= 0.4375 || step.iter().all(|v| (v - v.round()).abs() < 1e-5) {
        return 0.0;
    }
    let t = (position.abs() - 0.4375) * 16.0;
    0.5 * t * t * (3.0 - 2.0 * t)
}

fn seamless_sample(
    plane: &Plane,
    (width, height): Extent,
    [x, y]: [f32; 2],
    [u, v]: [f32; 2],
    [cosine, sine]: [f32; 2],
    scale: f32,
) -> f32 {
    let aspect = width as f32 / height as f32;
    let dx = [cosine / scale, -sine * aspect / scale];
    let dy = [sine / aspect / scale, cosine / scale];
    let wx = edge_weight(x, dx);
    let wy = edge_weight(y, dy);
    let sample = |u, v| bilinear(plane, width, axis(u, width, true), axis(v, height, true));
    let row = |u, v| {
        let value = sample(u, v);
        if wx == 0.0 {
            return value;
        }
        mix(
            value,
            sample(u - x.signum() * dx[0], v - x.signum() * dx[1]),
            wx,
        )
    };
    let value = row(u, v);
    if wy == 0.0 {
        return value;
    }
    mix(
        value,
        row(u - y.signum() * dy[0], v - y.signum() * dy[1]),
        wy,
    )
}

#[derive(Clone, Copy)]
pub enum Warp {
    Radial {
        vertical: bool,
        turns: f32,
    },
    Transform {
        scale: f32,
        rotation: [f32; 2],
        offset: [f32; 2],
        clamp: bool,
        seamless: bool,
    },
}

impl From<UvSettings> for Warp {
    fn from(settings: UvSettings) -> Self {
        match settings {
            UvSettings::Radial { vertical, twist } => Self::Radial {
                vertical,
                turns: (twist - 100.0) / 100.0,
            },
            UvSettings::Transform(settings) => {
                let rotation = match settings.rotation.rem_euclid(360.0) {
                    0.0 | 360.0 => [1.0, 0.0],
                    90.0 => [0.0, 1.0],
                    180.0 => [-1.0, 0.0],
                    270.0 => [0.0, -1.0],
                    angle => {
                        let (sine, cosine) = angle.to_radians().sin_cos();
                        [cosine, sine]
                    }
                };
                let periodic =
                    !settings.clamp && settings.percent == 100.0 && rotation == [1.0, 0.0];
                let offset = [settings.offset_x, settings.offset_y]
                    .map(|value| if periodic { value % 100.0 } else { value } / 100.0);
                Self::Transform {
                    scale: settings.percent / 100.0,
                    rotation,
                    offset,
                    clamp: settings.clamp,
                    seamless: !settings.clamp && settings.seamless,
                }
            }
        }
    }
}

impl Warp {
    pub fn sample(self, plane: &Plane, pixel: usize, extent: Extent) -> f32 {
        let center = center(pixel, extent);
        let (uv, repeat) = match self {
            Self::Radial { vertical, turns } => {
                let [x, y] = circular_offset(center, extent);
                let r = radius([x, y]);
                if r > 1.0 {
                    return 0.0;
                }
                let mut angle = if x == 0.0 && y == 0.0 {
                    0.0
                } else {
                    x.atan2(-y) / TAU
                };
                if turns != 0.0 {
                    // Anchor the outside of the disk and offset along the angular axis.
                    angle += turns * (r - 1.0);
                }
                if vertical {
                    ([r, angle], [false, true])
                } else {
                    ([angle, r], [true, false])
                }
            }
            Self::Transform {
                scale,
                rotation,
                offset,
                clamp,
                seamless,
            } => {
                let unrotated = rotation == [1.0, 0.0];
                if unrotated && scale == 1.0 {
                    if offset == [0.0, 0.0] {
                        return plane.value(pixel);
                    }
                    if !clamp {
                        let (width, height) = extent;
                        return bilinear(
                            plane,
                            width,
                            shifted_axis((pixel % width as usize) as u32, width, offset[0]),
                            shifted_axis((pixel / width as usize) as u32, height, offset[1]),
                        );
                    }
                }
                // Rotate in pixel space so a turn keeps its shape on a rectangular canvas.
                let [mut x, mut y] = [center[0] - offset[0], center[1] - offset[1]];
                if !unrotated {
                    let [cosine, sine] = rotation;
                    let aspect = extent.0 as f32 / extent.1 as f32;
                    (x, y) = (
                        cosine * x + sine * y / aspect,
                        cosine * y - sine * x * aspect,
                    );
                }
                let uv = [x, y].map(|point| point / scale + 0.5);
                if clamp && uv.iter().any(|point| !(0.0..=1.0).contains(point)) {
                    return 0.0;
                }
                if seamless && (center[0].abs() > 0.4375 || center[1].abs() > 0.4375) {
                    return seamless_sample(plane, extent, center, uv, rotation, scale);
                }
                (uv, [!clamp, !clamp])
            }
        };
        if let Plane::Constant(value) = plane {
            return *value;
        }
        bilinear(
            plane,
            extent.0,
            axis(uv[0], extent.0, repeat[0]),
            axis(uv[1], extent.1, repeat[1]),
        )
    }
}

#[derive(Clone, Copy)]
pub struct Mask {
    scale: [f32; 2],
    outer: f32,
    inner: f32,
    sector: f32,
    apothem: f32,
    box_outline: bool,
    line_axis: Option<usize>,
    invert: bool,
}

impl From<ShapeSettings> for Mask {
    fn from(settings: ShapeSettings) -> Self {
        let outer = settings.size / 100.0;
        let mut scale = [settings.size_x / 100.0, settings.size_y / 100.0];
        let line_axis =
            (settings.form == ShapeForm::Line).then_some(if settings.vertical { 0 } else { 1 });
        if let Some(axis) = line_axis {
            scale[axis] *= settings.thickness / 100.0;
        }
        let sector = if settings.corners == 0 {
            0.0
        } else {
            TAU / f32::from(settings.corners)
        };
        Self {
            scale,
            outer,
            inner: outer * (1.0 - settings.softness / 100.0),
            sector,
            apothem: (sector * 0.5).cos(),
            box_outline: settings.form != ShapeForm::Circle,
            line_axis,
            invert: settings.invert,
        }
    }
}

impl Mask {
    pub fn sample(self, pixel: usize, extent: Extent) -> f32 {
        let outside = if self.invert { 1.0 } else { 0.0 };
        if self.outer == 0.0 || self.scale.contains(&0.0) {
            return outside;
        }
        let [x, y] = circular_offset(center(pixel, extent), extent);
        let point = [x / self.scale[0], y / self.scale[1]];
        let distance = if let Some(axis) = self.line_axis {
            if 2.0 * point[1 - axis].abs() > self.outer {
                return outside;
            }
            2.0 * point[axis].abs()
        } else if self.box_outline {
            2.0 * point[0].abs().max(point[1].abs())
        } else {
            let r = radius(point);
            if self.sector == 0.0 {
                r
            } else {
                // In the top-down sampling grid, the polygon's first vertex points up.
                let [x, y] = point;
                let angle = if y == 0.0 {
                    x.signum() * FRAC_PI_2
                } else {
                    x.atan2(-y)
                };
                let within = angle - self.sector * (angle / self.sector).floor();
                r * (within - self.sector * 0.5).cos() / self.apothem
            }
        };
        let value = if self.inner >= self.outer {
            if distance <= self.outer {
                1.0
            } else {
                0.0
            }
        } else {
            let t = ((distance - self.inner) / (self.outer - self.inner)).clamp(0.0, 1.0);
            1.0 - t * t * (3.0 - 2.0 * t)
        };
        if self.invert {
            1.0 - value
        } else {
            value
        }
    }
}
