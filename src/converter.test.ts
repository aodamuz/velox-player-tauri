import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAudioImageInputArgs,
  buildCoverExtractArgs,
  buildCoverFilename,
  buildFfmpegArgs,
  buildFfmpegCodecArgs,
  buildOutputFilename,
  buildVideoFrameExtractArgs,
  clampContextMenuPosition,
  computeVideoCoverSeekSecs,
  CONVERSION_FORMATS,
  DEFAULT_CONVERSION_OPTIONS,
  formatBytes,
  formatProbeSummary,
  getAvailableFormatsForItems,
  getContextMenuLabels,
  groupConversionFormats,
  parseFfmpegProbeStderr,
  resolveContextTarget,
  sanitizeConversionOptions,
  STILL_IMAGE_FPS,
  validateConversionOptions,
} from './converter';

const videoItem = { id: 'path::C:/vid.mkv', title: 'vid.mkv', isAudio: false };
const audioItem = { id: 'path::C:/song.wav', title: 'song.wav', isAudio: true };
const audioItem2 = { id: 'path::C:/voice.ogg', title: 'voice.ogg', isAudio: true };

test('CONVERSION_FORMATS exposes strictly mp3, wav, and mp4', () => {
  assert.deepEqual(
    CONVERSION_FORMATS.map((f) => f.id),
    ['mp3', 'wav', 'mp4'],
  );
});

test('getAvailableFormatsForItems offers mp3, wav, and mp4 for both audio and video inputs', () => {
  const audioFormats = getAvailableFormatsForItems([audioItem, audioItem2]);
  assert.deepEqual(
    audioFormats.map((f) => f.id),
    ['mp3', 'wav', 'mp4'],
  );

  const videoFormats = getAvailableFormatsForItems([videoItem]);
  assert.deepEqual(
    videoFormats.map((f) => f.id),
    ['mp3', 'wav', 'mp4'],
  );

  assert.deepEqual(getAvailableFormatsForItems([]), []);
});

test('groupConversionFormats separates Audio and Video groups', () => {
  const groups = groupConversionFormats(getAvailableFormatsForItems([videoItem]));
  assert.deepEqual(
    groups.map((g) => ({ title: g.title, ids: g.formats.map((f) => f.id) })),
    [
      { title: 'Audio', ids: ['mp3', 'wav'] },
      { title: 'Video', ids: ['mp4'] },
    ],
  );
  assert.deepEqual(groupConversionFormats([]), []);
});

test('getContextMenuLabels formats header and convert trigger labels per target mode', () => {
  assert.deepEqual(getContextMenuLabels({ mode: 'current', items: [videoItem] }), {
    headerLabel: 'vid.mkv',
    convertLabel: 'Convert current to',
  });
  assert.deepEqual(getContextMenuLabels({ mode: 'history-item', items: [audioItem] }), {
    headerLabel: 'song.wav',
    convertLabel: 'Convert to',
  });
  assert.deepEqual(
    getContextMenuLabels({ mode: 'selected-history', items: [audioItem, audioItem2] }),
    {
      headerLabel: '2 selected',
      convertLabel: 'Convert selected (2)',
    },
  );
  assert.deepEqual(getContextMenuLabels({ mode: 'all-history', items: [videoItem] }), {
    headerLabel: 'Full history (1)',
    convertLabel: 'Convert history (1)',
  });
  assert.deepEqual(getContextMenuLabels({ mode: 'all-history', items: [] }), {
    headerLabel: 'No active file',
    convertLabel: 'Convert file',
  });
});

test('resolveContextTarget resolves history item, current player item, selected, or all', () => {
  assert.deepEqual(
    resolveContextTarget({
      zone: 'history-item',
      clickedHistoryId: audioItem.id,
      currentItem: videoItem,
      history: [videoItem, audioItem, audioItem2],
      selectedHistoryIds: [audioItem2.id],
    }),
    { mode: 'history-item', items: [audioItem] },
  );

  assert.deepEqual(
    resolveContextTarget({
      zone: 'player',
      currentItem: videoItem,
      history: [videoItem, audioItem],
      selectedHistoryIds: [audioItem.id],
    }),
    { mode: 'current', items: [videoItem] },
  );

  assert.deepEqual(
    resolveContextTarget({
      zone: 'history-empty',
      currentItem: videoItem,
      history: [videoItem, audioItem, audioItem2],
      selectedHistoryIds: [audioItem.id, audioItem2.id],
    }),
    { mode: 'selected-history', items: [audioItem, audioItem2] },
  );

  assert.deepEqual(
    resolveContextTarget({
      zone: 'stage-empty',
      currentItem: null,
      history: [videoItem, audioItem],
      selectedHistoryIds: [],
    }),
    { mode: 'all-history', items: [videoItem, audioItem] },
  );
});

test('buildOutputFilename and buildCoverFilename handle extensions safely', () => {
  assert.equal(buildOutputFilename('C:\\Media\\clip.mkv', 'mp4'), 'clip.mp4');
  assert.equal(buildOutputFilename('/home/user/track.ogg', 'mp3'), 'track.mp3');
  assert.equal(buildOutputFilename('movie.mp4', 'mp4'), 'movie_converted.mp4');
  assert.equal(buildCoverFilename('C:\\Music\\song.flac', 'png'), 'song_cover.png');
  assert.equal(buildCoverFilename('/music/album.mp3', 'mjpeg'), 'album_cover.jpg');
});

test('buildFfmpegCodecArgs preserves metadata and cover art for MP3 audio with attached_pic', () => {
  const probe = {
    hasVideo: false,
    hasAudio: true,
    hasCoverArt: true,
    coverArtStreamIndex: 1,
    coverArtCodec: 'mjpeg',
  };
  const args = buildFfmpegCodecArgs(
    'mp3',
    true,
    true,
    { preserveMetadata: true, mp3Mode: 'cbr', mp3BitrateKbps: 320, sampleRate: 48000, channels: 2 },
    probe,
  );
  assert.equal(args.includes('-map_metadata'), true);
  assert.equal(args.includes('-id3v2_version'), true);
  assert.equal(args.includes('3'), true);
  assert.equal(args.includes('0:1'), true);
  assert.equal(args.includes('attached_pic'), true);
  assert.equal(args.includes('320k'), true);
  assert.equal(args.includes('48000'), true);
  assert.equal(args.includes('-ac'), true);
  assert.equal(args.includes('-vn'), false);
});

test('buildFfmpegCodecArgs strips video when extracting MP3 from video and supports VBR', () => {
  const probe = {
    hasVideo: true,
    hasAudio: true,
    hasCoverArt: false,
  };
  const args = buildFfmpegCodecArgs(
    'mp3',
    false,
    true,
    { preserveMetadata: true, mp3Mode: 'vbr', mp3VbrQuality: 0 },
    probe,
  );
  assert.equal(args.includes('-vn'), true);
  assert.equal(args.includes('libmp3lame'), true);
  assert.equal(args.includes('-q:a'), true);
  assert.equal(args.includes('0'), true);
  assert.equal(args.includes('-b:a'), false);
});

test('buildFfmpegCodecArgs handles WAV metadata without mapping cover stream', () => {
  const probe = {
    hasVideo: false,
    hasAudio: true,
    hasCoverArt: true,
    coverArtStreamIndex: 1,
    coverArtCodec: 'png',
  };
  const args = buildFfmpegCodecArgs(
    'wav',
    true,
    true,
    { preserveMetadata: true, wavCodec: 'pcm_s24le', sampleRate: 96000 },
    probe,
  );
  assert.equal(args.includes('-map_metadata'), true);
  assert.equal(args.includes('-vn'), true);
  assert.equal(args.includes('pcm_s24le'), true);
  assert.equal(args.includes('96000'), true);
  assert.equal(args.includes('0:1'), false);

  const coverArgs = buildCoverExtractArgs('in.flac', 'out_cover.png', 1, 'png');
  assert.equal(coverArgs.includes('0:1'), true);
  assert.equal(coverArgs.includes('-frames:v'), true);
  assert.equal(coverArgs.includes('copy'), true);
});

test('buildFfmpegCodecArgs supports MP4 CRF, bitrate, copy, custom scale, and audio-only with cover', () => {
  const videoProbe = { hasVideo: true, hasAudio: true, hasCoverArt: false, width: 1920, height: 1080 };
  const crfArgs = buildFfmpegArgs(
    'in.mkv',
    'out.mp4',
    'mp4',
    false,
    true,
    {
      mp4VideoMode: 'crf',
      mp4Crf: 20,
      mp4Resolution: '720p',
      mp4Fps: 30,
      mp4Preset: 'fast',
      mp4AudioBitrateKbps: 256,
    },
    videoProbe,
  );
  assert.equal(crfArgs.includes('libx264'), true);
  assert.equal(crfArgs.includes('fast'), true);
  assert.equal(crfArgs.includes('20'), true);
  assert.equal(crfArgs.includes('720'), false); // inside scale expression string
  assert.equal(crfArgs.some((a) => a.includes('scale=-2:') && a.includes('720')), true);
  assert.equal(crfArgs.includes('-r'), true);
  assert.equal(crfArgs.includes('256k'), true);
  assert.equal(crfArgs.includes('+faststart'), true);

  const bitrateArgs = buildFfmpegCodecArgs(
    'mp4',
    false,
    true,
    { mp4VideoMode: 'bitrate', mp4VideoBitrateKbps: 6000, mp4Resolution: 'custom', mp4CustomWidth: 1280, mp4CustomHeight: 720 },
    videoProbe,
  );
  assert.equal(bitrateArgs.includes('-b:v'), true);
  assert.equal(bitrateArgs.includes('6000k'), true);
  assert.equal(bitrateArgs.some((a) => a.includes('scale=1280:720')), true);

  const copyArgs = buildFfmpegCodecArgs('mp4', false, true, { mp4VideoMode: 'copy' }, videoProbe);
  assert.equal(copyArgs.includes('-c'), true);
  assert.equal(copyArgs.includes('copy'), true);
  assert.equal(copyArgs.includes('libx264'), false);

  const audioWithCover = {
    hasVideo: false,
    hasAudio: true,
    hasCoverArt: true,
    coverArtStreamIndex: 1,
    coverArtCodec: 'webp',
  };
  const audioMp4Args = buildFfmpegCodecArgs('mp4', true, true, { preserveMetadata: true }, audioWithCover);
  assert.equal(audioMp4Args.includes('0:1'), true);
  assert.equal(audioMp4Args.includes('mjpeg'), true);
  assert.equal(audioMp4Args.includes('attached_pic'), true);
  assert.equal(audioMp4Args.includes('aac'), true);
});

test('parseFfmpegProbeStderr parses audio with cover art and video MKV metadata', () => {
  const flacStderr = `
Input #0, flac, from 'album.flac':
  Duration: 00:03:45.67, start: 0.000000, bitrate: 1024 kb/s
  Stream #0:0: Audio: flac, 44100 Hz, stereo, s16
  Stream #0:1: Video: mjpeg (Baseline), yuvj444p(pc), 1000x1000, 90k tbr (attached pic)
`;
  const flacInfo = parseFfmpegProbeStderr(flacStderr);
  assert.equal(flacInfo.hasAudio, true);
  assert.equal(flacInfo.hasVideo, false);
  assert.equal(flacInfo.hasCoverArt, true);
  assert.equal(flacInfo.coverArtStreamIndex, 1);
  assert.equal(flacInfo.coverArtCodec, 'mjpeg');
  assert.equal(flacInfo.audioCodec, 'flac');
  assert.equal(flacInfo.sampleRate, 44100);
  assert.equal(flacInfo.channels, 2);
  assert.equal(flacInfo.bitrateKbps, 1024);
  assert.ok(Math.abs((flacInfo.durationSecs ?? 0) - 225.67) < 0.01);
  assert.ok(formatProbeSummary(flacInfo).includes('With cover art'));

  const mkvStderr = `
Input #0, matroska,webm, from 'clip.mkv':
  Duration: 00:01:02.50, start: 0.000000, bitrate: 4800 kb/s
  Stream #0:0: Video: h264 (High), yuv420p(tv), 1920x1080, 29.97 fps, 29.97 tbr
  Stream #0:1(eng): Audio: opus, 48000 Hz, stereo, fltp
`;
  const mkvInfo = parseFfmpegProbeStderr(mkvStderr);
  assert.equal(mkvInfo.hasVideo, true);
  assert.equal(mkvInfo.hasAudio, true);
  assert.equal(mkvInfo.hasCoverArt, false);
  assert.equal(mkvInfo.width, 1920);
  assert.equal(mkvInfo.height, 1080);
  assert.equal(mkvInfo.fps, 29.97);
  assert.equal(mkvInfo.videoCodec, 'h264');
  assert.equal(mkvInfo.audioCodec, 'opus');

  // FFmpeg 5/6/7/8 includes hex stream IDs like [0x1] before (lang)
  const ff5Mp4Stderr = `
Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'clip.mp4':
  Duration: 00:00:10.00, start: 0.000000, bitrate: 118 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(progressive), 1280x720, 35 kb/s, 30 fps, 30 tbr
  Stream #0:1[0x2](eng): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, stereo, fltp, 73 kb/s
  Stream #0:2[0x0]: Video: mjpeg (Baseline), yuvj420p, 1280x720, 90k tbr (attached pic)
`;
  const ff5Info = parseFfmpegProbeStderr(ff5Mp4Stderr);
  assert.equal(ff5Info.hasVideo, true);
  assert.equal(ff5Info.hasAudio, true);
  assert.equal(ff5Info.hasCoverArt, true);
  assert.equal(ff5Info.coverArtStreamIndex, 2);
  assert.equal(ff5Info.durationSecs, 10);
  assert.equal(ff5Info.width, 1280);
  assert.equal(ff5Info.height, 720);
  assert.equal(ff5Info.videoCodec, 'h264');
  assert.equal(ff5Info.audioCodec, 'aac');
});

test('validateConversionOptions and sanitizeConversionOptions protect invalid inputs', () => {
  assert.equal(validateConversionOptions('mp3', DEFAULT_CONVERSION_OPTIONS), null);
  assert.ok(
    validateConversionOptions('mp3', { ...DEFAULT_CONVERSION_OPTIONS, mp3BitrateKbps: 16 }),
  );
  assert.ok(
    validateConversionOptions('mp4', {
      ...DEFAULT_CONVERSION_OPTIONS,
      mp4Resolution: 'custom',
      mp4CustomWidth: 1281,
      mp4CustomHeight: 720,
    }),
  );
  assert.equal(
    validateConversionOptions('mp4', {
      ...DEFAULT_CONVERSION_OPTIONS,
      mp4Resolution: 'custom',
      mp4CustomWidth: 1280,
      mp4CustomHeight: 720,
    }),
    null,
  );
  assert.equal(sanitizeConversionOptions({ mp3BitrateKbps: 9999 }).mp3BitrateKbps, 320);
  assert.equal(formatBytes(1024 * 1024 * 35), '35.0 MB');
});

test('clampContextMenuPosition keeps menu inside viewport and flips submenu near right edge', () => {
  const normal = clampContextMenuPosition(100, 120, 220, 160, 1280, 720);
  assert.deepEqual(normal, { x: 100, y: 120, openSubmenuLeft: false });

  const nearBottomRight = clampContextMenuPosition(1250, 700, 220, 160, 1280, 720);
  assert.equal(nearBottomRight.x, 1280 - 220 - 8);
  assert.equal(nearBottomRight.y, 720 - 160 - 8);
  assert.equal(nearBottomRight.openSubmenuLeft, true);
});

test('buildAudioImageInputArgs keeps FPS at 1 and matches audio duration safely', () => {
  assert.equal(STILL_IMAGE_FPS, 1);

  assert.deepEqual(buildAudioImageInputArgs('/tmp/cover.png', 183.42), [
    '-loop',
    '1',
    '-framerate',
    '1',
    '-t',
    '183',
    '-i',
    '/tmp/cover.png',
  ]);

  assert.deepEqual(buildAudioImageInputArgs('/tmp/cover.jpg', 5.92), [
    '-loop',
    '1',
    '-framerate',
    '1',
    '-t',
    '5',
    '-i',
    '/tmp/cover.jpg',
  ]);

  // Sub-second clips omit -loop 1 to avoid hanging FFmpeg.
  assert.deepEqual(buildAudioImageInputArgs('/tmp/cover.png', 0.4), [
    '-framerate',
    '1',
    '-i',
    '/tmp/cover.png',
  ]);

  // Unknown duration keeps -loop 1 (paired with -shortest in codec args).
  assert.deepEqual(buildAudioImageInputArgs('/tmp/cover.png', null), [
    '-loop',
    '1',
    '-framerate',
    '1',
    '-i',
    '/tmp/cover.png',
  ]);
});

test('buildFfmpegArgs encodes audio + static image into 1 fps MP4 preserving audio duration and metadata', () => {
  const probe = {
    durationSecs: 183.42,
    hasVideo: false,
    hasAudio: true,
    hasCoverArt: true,
    coverArtStreamIndex: 1,
    coverArtCodec: 'mjpeg',
  };

  const extraInputs = buildAudioImageInputArgs('cover.jpg', probe.durationSecs);
  const args = buildFfmpegArgs(
    'song.flac',
    'song.mp4',
    'mp4',
    true,
    true,
    {
      preserveMetadata: true,
      mp4VideoMode: 'copy', // Must fall back to H.264 encode when image input is provided
      mp4Crf: 22,
      mp4Resolution: '1080p',
      mp4AudioBitrateKbps: 256,
    },
    probe,
    extraInputs,
    { hasImageInput: true },
  );

  assert.deepEqual(args.slice(0, 10), [
    '-i',
    'song.flac',
    '-loop',
    '1',
    '-framerate',
    '1',
    '-t',
    '183',
    '-i',
    'cover.jpg',
  ]);
  assert.equal(args.includes('-map_metadata'), true);
  assert.equal(args.includes('1:v:0'), true);
  assert.equal(args.includes('0:a:0'), true);
  assert.equal(args.includes('libx264'), true);
  assert.equal(args.includes('-tune'), true);
  assert.equal(args.includes('stillimage'), true);
  assert.equal(args.includes('yuv420p'), true);
  assert.equal(args[args.indexOf('-r') + 1], '1');
  assert.equal(args.includes('-crf'), true);
  assert.equal(args.includes('22'), true);
  assert.equal(args.some((a) => a.includes('scale=-2:') && a.includes('1080')), true);
  assert.equal(args.includes('aac'), true);
  assert.equal(args.includes('256k'), true);
  assert.equal(args.includes('-shortest'), false);
  assert.equal(args.includes('-t'), true);

  // Sub-second clip sets output -t to exact audio duration.
  const shortProbe = { durationSecs: 0.45, hasVideo: false, hasAudio: true, hasCoverArt: false };
  const shortArgs = buildFfmpegArgs(
    'bip.wav',
    'bip.mp4',
    'mp4',
    true,
    true,
    DEFAULT_CONVERSION_OPTIONS,
    shortProbe,
    buildAudioImageInputArgs('cover.png', shortProbe.durationSecs),
    { hasImageInput: true },
  );
  assert.equal(shortArgs.includes('-loop'), false);
  assert.equal(shortArgs[shortArgs.indexOf('-t') + 1], '0.450');

  // Unknown duration falls back to -shortest.
  const unknownProbe = { hasVideo: false, hasAudio: true, hasCoverArt: false };
  const unknownArgs = buildFfmpegCodecArgs(
    'mp4',
    true,
    true,
    DEFAULT_CONVERSION_OPTIONS,
    unknownProbe,
    { hasImageInput: true },
  );
  assert.equal(unknownArgs.includes('-shortest'), true);
});

test('buildFfmpegCodecArgs embeds extracted video frame as MP3 cover only when preserveMetadata is enabled', () => {
  const videoProbe = { durationSecs: 120, hasVideo: true, hasAudio: true, hasCoverArt: false };

  const withCover = buildFfmpegCodecArgs(
    'mp3',
    false,
    true,
    { preserveMetadata: true, extractVideoFrameAsCover: true, mp3Mode: 'cbr', mp3BitrateKbps: 192 },
    videoProbe,
    { hasExternalCoverInput: true },
  );
  assert.equal(withCover.includes('-map_metadata'), true);
  assert.equal(withCover[withCover.indexOf('-map_metadata') + 1], '0');
  assert.equal(withCover.includes('-id3v2_version'), true);
  assert.equal(withCover.includes('0:a:0'), true);
  assert.equal(withCover.includes('1:v:0'), true);
  assert.equal(withCover.includes('-c:v'), true);
  assert.equal(withCover.includes('attached_pic'), true);
  assert.equal(withCover.includes('-vn'), false);

  const withoutMetadata = buildFfmpegCodecArgs(
    'mp3',
    false,
    true,
    { preserveMetadata: false, extractVideoFrameAsCover: true },
    videoProbe,
    { hasExternalCoverInput: true },
  );
  assert.equal(withoutMetadata[withoutMetadata.indexOf('-map_metadata') + 1], '-1');
  assert.equal(withoutMetadata.includes('1:v:0'), false);
  assert.equal(withoutMetadata.includes('attached_pic'), false);
  assert.equal(withoutMetadata.includes('-vn'), true);
});

test('computeVideoCoverSeekSecs and buildVideoFrameExtractArgs handle positions safely', () => {
  assert.equal(computeVideoCoverSeekSecs(undefined, 10), 0);
  assert.equal(computeVideoCoverSeekSecs(0, 50), 0);
  assert.equal(computeVideoCoverSeekSecs(100, 0), 0);
  assert.equal(computeVideoCoverSeekSecs(100, 10), 10);
  assert.equal(computeVideoCoverSeekSecs(60, 25), 15);
  assert.equal(computeVideoCoverSeekSecs(1, 99), 0.9);
  assert.equal(computeVideoCoverSeekSecs(10, 150), 9.9);

  const extractAtStart = buildVideoFrameExtractArgs('clip.mkv', 'cover.jpg', 0);
  assert.equal(extractAtStart.includes('-ss'), false);
  assert.equal(extractAtStart.includes('0:V:0'), true);
  assert.equal(extractAtStart.includes('mjpeg'), true);
  assert.equal(extractAtStart[extractAtStart.length - 1], 'cover.jpg');

  const extractAtSeek = buildVideoFrameExtractArgs('clip.mkv', 'cover.jpg', 12.5);
  const ssIdx = extractAtSeek.indexOf('-ss');
  const iIdx = extractAtSeek.indexOf('-i');
  assert.ok(ssIdx >= 0 && ssIdx < iIdx);
  assert.equal(extractAtSeek[ssIdx + 1], '12.50');

  assert.equal(
    sanitizeConversionOptions({ extractVideoFrameAsCover: true, videoCoverTimePercent: 180 })
      .extractVideoFrameAsCover,
    true,
  );
  assert.equal(sanitizeConversionOptions({ videoCoverTimePercent: 180 }).videoCoverTimePercent, 95);
  assert.equal(sanitizeConversionOptions({ videoCoverTimePercent: -20 }).videoCoverTimePercent, 0);
  assert.equal(sanitizeConversionOptions({}).extractVideoFrameAsCover, false);
  assert.equal(sanitizeConversionOptions({}).videoCoverTimePercent, 10);
});
