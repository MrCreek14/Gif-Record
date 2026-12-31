use std::{
    os::windows::ffi::OsStrExt,
    path::Path,
    ptr, slice,
    sync::atomic::{AtomicBool, Ordering},
};
use windows::{
    core::{GUID, PCWSTR},
    Win32::{
        Media::MediaFoundation::*,
        System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED},
    },
};

const VIDEO_STREAM: u32 = MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32;
pub const TICKS_PER_MS: i64 = 10_000;

const RPC_E_CHANGED_MODE: windows::core::HRESULT =
    windows::core::HRESULT(0x8001_0106_u32 as i32);

pub struct MediaFoundation {
    com_initialized: bool,
}

impl MediaFoundation {
    pub fn start() -> windows::core::Result<Self> {
        unsafe {
            let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
            let com_initialized = if hr == RPC_E_CHANGED_MODE {
                false
            } else {
                hr.ok()?;
                true
            };
            if let Err(error) = MFStartup(MF_VERSION, MFSTARTUP_NOSOCKET) {
                if com_initialized {
                    CoUninitialize();
                }
                return Err(error);
            }
            Ok(Self { com_initialized })
        }
    }
}

impl Drop for MediaFoundation {
    fn drop(&mut self) {
        unsafe {
            let _ = MFShutdown();
            if self.com_initialized {
                CoUninitialize();
            }
        }
    }
}

fn wide_path(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain(Some(0)).collect()
}

pub struct VideoReader {
    reader: IMFSourceReader,
    pub duration: i64,
    width: u32,
    height: u32,
    stride: i32,
    rotation: u32,
}

impl VideoReader {
    pub fn open(path: &Path) -> windows::core::Result<Self> {
        let path = wide_path(path);
        unsafe {
            let stream = MFCreateFile(
                MF_ACCESSMODE_READ,
                MF_OPENMODE_FAIL_IF_NOT_EXIST,
                MF_FILEFLAGS_NONE,
                PCWSTR(path.as_ptr()),
            )?;
            let mut attributes = None;
            MFCreateAttributes(&mut attributes, 1)?;
            let attributes = attributes.unwrap();
            attributes.SetUINT32(&MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING, 1)?;
            let reader = MFCreateSourceReaderFromByteStream(&stream, &attributes)?;
            reader.SetStreamSelection(MF_SOURCE_READER_ALL_STREAMS.0 as u32, false)?;
            reader.SetStreamSelection(VIDEO_STREAM, true)?;
            let native = reader.GetNativeMediaType(VIDEO_STREAM, 0)?;
            let rotation = native.GetUINT32(&MF_MT_VIDEO_ROTATION).unwrap_or(0);
            let output = MFCreateMediaType()?;
            output.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
            output.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_RGB32)?;
            reader.SetCurrentMediaType(VIDEO_STREAM, None, &output)?;
            let duration = reader
                .GetPresentationAttribute(MF_SOURCE_READER_MEDIASOURCE.0 as u32, &MF_PD_DURATION)?;
            let (width, height, stride) = Self::layout(&reader)?;
            Ok(Self {
                reader,
                duration: i64::try_from(&duration)?,
                width,
                height,
                stride,
                rotation,
            })
        }
    }

    fn layout(reader: &IMFSourceReader) -> windows::core::Result<(u32, u32, i32)> {
        unsafe {
            let output = reader.GetCurrentMediaType(VIDEO_STREAM)?;
            let size = output.GetUINT64(&MF_MT_FRAME_SIZE)?;
            let width = (size >> 32) as u32;
            let height = size as u32;
            let stride = match output.GetUINT32(&MF_MT_DEFAULT_STRIDE) {
                Ok(stride) => stride as i32,
                Err(_) => MFGetStrideForBitmapInfoHeader(MFVideoFormat_RGB32.data1, width)?,
            };
            Ok((width, height, stride))
        }
    }

    pub fn dimensions(&self) -> (u32, u32) {
        match self.rotation {
            90 | 270 => (self.height, self.width),
            _ => (self.width, self.height),
        }
    }

    pub fn seek(&self, time: i64) -> windows::core::Result<()> {
        unsafe {
            self.reader
                .SetCurrentPosition(&GUID::zeroed(), &time.into())
        }
    }

    pub fn next(
        &mut self,
        cancelled: &AtomicBool,
    ) -> Result<Option<(i64, IMFSample, i32)>, String> {
        loop {
            if cancelled.load(Ordering::Relaxed) {
                return Err("已取消转换".into());
            }
            let (mut timestamp, mut flags, mut sample) = (0, 0, None);
            unsafe {
                self.reader
                    .ReadSample(
                        VIDEO_STREAM,
                        0,
                        None,
                        Some(&mut flags),
                        Some(&mut timestamp),
                        Some(&mut sample),
                    )
                    .map_err(|error| format!("读取视频帧失败（{error}）"))?;
            }
            if flags & MF_SOURCE_READERF_ERROR.0 as u32 != 0 {
                return Err("读取视频帧失败".into());
            }
            if flags & MF_SOURCE_READERF_CURRENTMEDIATYPECHANGED.0 as u32 != 0 {
                let (width, height, stride) = Self::layout(&self.reader)
                    .map_err(|error| format!("读取视频帧尺寸失败（{error}）"))?;
                if (width, height) != (self.width, self.height) {
                    return Err("视频中途改变了画面尺寸".into());
                }
                self.stride = stride;
            }
            if let Some(sample) = sample {
                return Ok(Some((timestamp, sample, self.stride)));
            }
            if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
                return Ok(None);
            }
        }
    }

    pub fn pixels(&self, sample: &IMFSample, stride: i32) -> Result<image::RgbaImage, String> {
        let row_bytes = self.width as usize * 4;
        let pitch = stride.unsigned_abs() as usize;
        let rows = self.height as usize;
        let read = || -> windows::core::Result<Option<Vec<u8>>> {
            unsafe {
                let buffer = sample.ConvertToContiguousBuffer()?;
                let (mut pixels, mut length) = (ptr::null_mut(), 0);
                buffer.Lock(&mut pixels, None, Some(&mut length))?;
                let bgra =
                    if pitch >= row_bytes && pitch * (rows - 1) + row_bytes <= length as usize {
                        let data = slice::from_raw_parts(pixels, length as usize);
                        let mut bgra = Vec::with_capacity(row_bytes * rows);
                        for row in 0..rows {
                            let offset = if stride < 0 { rows - 1 - row } else { row } * pitch;
                            bgra.extend_from_slice(&data[offset..offset + row_bytes]);
                        }
                        Some(bgra)
                    } else {
                        None
                    };
                buffer.Unlock()?;
                Ok(bgra)
            }
        };
        let mut pixels = read()
            .map_err(|error| format!("读取视频像素失败（{error}）"))?
            .ok_or("视频帧大小与像素数据不符")?;
        for pixel in pixels.chunks_exact_mut(4) {
            pixel[3] = 255;
        }
        // 保持 BGRA 通道
        let image = image::RgbaImage::from_raw(self.width, self.height, pixels).unwrap();
        Ok(match self.rotation {
            90 => image::imageops::rotate90(&image),
            180 => image::imageops::rotate180(&image),
            270 => image::imageops::rotate270(&image),
            _ => image,
        })
    }
}

pub struct VideoWriter {
    writer: IMFSinkWriter,
    stream: u32,
}

impl VideoWriter {
    pub fn open(path: &Path, width: u32, height: u32) -> windows::core::Result<Self> {
        let path = wide_path(path);
        unsafe {
            let writer = MFCreateSinkWriterFromURL(PCWSTR(path.as_ptr()), None, None)?;
            let output = video_type(&MFVideoFormat_H264, width, height)?;
            let bitrate = (width * height * 4).clamp(400_000, 20_000_000);
            output.SetUINT32(&MF_MT_AVG_BITRATE, bitrate)?;
            let stream = writer.AddStream(&output)?;
            let input = video_type(&MFVideoFormat_NV12, width, height)?;
            input.SetUINT32(&MF_MT_DEFAULT_STRIDE, width)?;
            writer.SetInputMediaType(stream, &input, None)?;
            writer.BeginWriting()?;
            Ok(Self { writer, stream })
        }
    }

    pub fn write(&self, pixels: &[u8], time: i64, duration: i64) -> windows::core::Result<()> {
        unsafe {
            let length = pixels.len() as u32;
            let buffer = MFCreateMemoryBuffer(length)?;
            let mut data = ptr::null_mut();
            buffer.Lock(&mut data, None, None)?;
            ptr::copy_nonoverlapping(pixels.as_ptr(), data, pixels.len());
            buffer.Unlock()?;
            buffer.SetCurrentLength(length)?;
            let sample = MFCreateSample()?;
            sample.AddBuffer(&buffer)?;
            sample.SetSampleTime(time)?;
            sample.SetSampleDuration(duration)?;
            self.writer.WriteSample(self.stream, &sample)
        }
    }

    pub fn finish(self) -> windows::core::Result<()> {
        unsafe { self.writer.Finalize() }
    }
}

unsafe fn video_type(
    subtype: &GUID,
    width: u32,
    height: u32,
) -> windows::core::Result<IMFMediaType> {
    let media = MFCreateMediaType()?;
    media.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
    media.SetGUID(&MF_MT_SUBTYPE, subtype)?;
    media.SetUINT64(
        &MF_MT_FRAME_SIZE,
        (u64::from(width) << 32) | u64::from(height),
    )?;
    media.SetUINT64(&MF_MT_FRAME_RATE, (30u64 << 32) | 1)?;
    media.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, (1u64 << 32) | 1)?;
    media.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
    media.SetUINT32(&MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709.0 as u32)?;
    media.SetUINT32(&MF_MT_VIDEO_PRIMARIES, MFVideoPrimaries_BT709.0 as u32)?;
    media.SetUINT32(&MF_MT_TRANSFER_FUNCTION, MFVideoTransFunc_709.0 as u32)?;
    media.SetUINT32(&MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235.0 as u32)?;
    Ok(media)
}
