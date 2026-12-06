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

fn mix(a: f32, b: f32, weight: f32) -> f32 {
    if weight == 0.0 || a == b {
        a
    } else {
        a * (1.0 - weight) + b * weight
    }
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
                Self::Transform {
                    scale: settings.percent / 100.0,
                    rotation,
                    offset: [settings.offset_x / 100.0, settings.offset_y / 100.0],
                    clamp: settings.clamp,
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
            } => {
                let unrotated = rotation == [1.0, 0.0];
                if unrotated && offset == [0.0, 0.0] && scale == 1.0 {
                    return plane.value(pixel);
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
                (uv, [!clamp, !clamp])
            }
        };
        if let Plane::Constant(value) = plane {
            return *value;
        }
        let (x0, x1, x_weight) = axis(uv[0], extent.0, repeat[0]);
        let (y0, y1, y_weight) = axis(uv[1], extent.1, repeat[1]);
        let pixel = |x, y| plane.value(y * extent.0 as usize + x);
        mix(
            mix(pixel(x0, y0), pixel(x1, y0), x_weight),
            mix(pixel(x0, y1), pixel(x1, y1), x_weight),
            y_weight,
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
        let line_axis = (settings.form == ShapeForm::Line)
            .then_some(if settings.vertical { 0 } else { 1 });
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
