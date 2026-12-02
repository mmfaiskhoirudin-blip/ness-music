'use strict';
const https = require('https');
const url = require('url');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

function createDownloadEncodeRoutes(ctx = {}) {
  const {
    resolveBinary,
    logger,
    fetch,
    isSafeMediaUrl,
    downloadInFlight,
    YT_EXTRACTOR_ARGS,
    cleanTrackId,
    findCachedFile,
    normalizeSoundCloudUrl,
    executeYtDlp,
    upgradeArtworkUrl,
    getDownloadsDir,
    sanitizeFilename,
    invalidateDownloadsIndex,
    cleanupDownloadArtifacts
  } = ctx;

  async function downloadCoverTemp(thumbUrl, tmpDir) {
    if (!thumbUrl || typeof thumbUrl !== 'string') return null;
    const targetUrl = upgradeArtworkUrl(thumbUrl) || thumbUrl;
    if (!targetUrl) return null;
    const coverTmp = path.join(tmpDir, 'cover_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8) + '.jpg');
    try {
      if (/^https?:\/\//i.test(targetUrl)) {
        const resp = await fetch(targetUrl, { signal: AbortSignal.timeout(10000) });
        if (!resp.ok) return null;
        const buf = Buffer.from(await resp.arrayBuffer());
        if (!buf || buf.length < 32) return null;
        await fs.promises.writeFile(coverTmp, buf);
        return coverTmp;
      } else if (fs.existsSync(targetUrl)) {
        await fs.promises.copyFile(targetUrl, coverTmp);
        return coverTmp;
      }
    } catch (err) {
      try { if (fs.existsSync(coverTmp)) await fs.promises.unlink(coverTmp); } catch (_) {}
    }
    return null;
  }

  async function handleDownload(req, res, trackUrl, title, artist, format = 'mp3', quality = '0', startParam = null, endParam = null, raw = false, trackId = null, streamUrlParam = null) {
    trackUrl = normalizeSoundCloudUrl(trackUrl);
    if (!trackUrl && (!title || !artist)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'missing track information' }));
    }

    let start = null;
    if (startParam !== null && startParam !== undefined && startParam !== '') {
      const n = typeof startParam === 'number' ? startParam : parseFloat(startParam);
      if (!isNaN(n)) start = Math.max(0, n);
    }
    let end = null;
    if (endParam !== null && endParam !== undefined && endParam !== '') {
      const n = typeof endParam === 'number' ? endParam : parseFloat(endParam);
      if (!isNaN(n)) end = Math.max(0, n);
    }

    const trimArgs = [];
    if (start !== null || end !== null) {
      const s = start !== null ? start : 0;
      trimArgs.push('--postprocessor-args', 'ffmpeg:-ss ' + s + (end ? ' -to ' + end : ''));
    }

    const isRaw = Boolean(raw);
    const parsedUrl = (req && req.url) ? url.parse(req.url, true) : { query: {} };
    let downloadsDir = getDownloadsDir();
    const customDir = parsedUrl.query && parsedUrl.query.customDir;
    if (customDir) {
      try {
        if (!fs.existsSync(customDir)) {
          fs.mkdirSync(customDir, { recursive: true });
        }
        if (fs.existsSync(customDir)) {
          downloadsDir = customDir;
        }
      } catch (_) {}
    }
    const tmpDir = path.join(downloadsDir, '.tmp');
    if (!fs.existsSync(tmpDir)) {
      try { await fs.promises.mkdir(tmpDir, { recursive: true }); } catch (_) {}
    }

    const thumbUrl = parsedUrl.query && parsedUrl.query.thumbnail;
    let coverTmp = null;
    if (thumbUrl && !isRaw) {
      try {
        coverTmp = await downloadCoverTemp(thumbUrl, tmpDir);
      } catch (_) {}
    }

    const cleanTitle = sanitizeFilename(title || 'untitled');
    const cleanArtist = sanitizeFilename(artist || 'unknown artist');
    const validFormats = ['mp3', 'm4a', 'flac', 'opus', 'wav', 'ogg'];
    const safeFormat = String(format || '').toLowerCase();
    const ext = isRaw ? 'wav' : (validFormats.includes(safeFormat) ? safeFormat : 'mp3');
    const safeQuality = /^\d+$/.test(String(quality)) ? String(quality) : '0';
    const tempName = isRaw ? ('raw_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8) + '.wav') : null;
    const outFilename = isRaw ? tempName : `${cleanArtist} - ${cleanTitle}.${ext}`;
    const outPath = isRaw ? path.join(tmpDir, tempName) : path.join(downloadsDir, outFilename);
    const tempTemplate = isRaw ? path.join(tmpDir, tempName.replace(/\.wav$/, '.%(ext)s')) : path.join(downloadsDir, `${cleanArtist} - ${cleanTitle}.%(ext)s`);

    let targetUrl = trackUrl;
    if (!isSafeMediaUrl(targetUrl) || targetUrl.includes('deezer.com')) {
      targetUrl = `ytsearch1:${cleanArtist} ${cleanTitle} official audio`;
    }

    let cleanId = cleanTrackId(trackId);
    if (!cleanId && targetUrl) {
      const vidMatch = String(targetUrl).match(/(?:v=|\/embed\/|\/watch\/|youtu\.be\/|\/v\/)([a-zA-Z0-9_-]{11})/);
      if (vidMatch) cleanId = cleanTrackId(vidMatch[1]);
    }

    const downloadKey = !isRaw ? JSON.stringify([cleanId || targetUrl, cleanArtist, cleanTitle, ext, safeQuality, start, end]) : null;
    if (downloadKey && downloadInFlight.has(downloadKey)) {
      const outcome = await downloadInFlight.get(downloadKey);
      res.writeHead(outcome.status, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(outcome.body));
    }

    let resolveDownload;
    const downloadPromise = downloadKey ? new Promise(resolve => { resolveDownload = resolve; }) : null;
    if (downloadKey) downloadInFlight.set(downloadKey, downloadPromise);
    let downloadOutcome = null;
    const sendDownloadResponse = (status, body) => {
      downloadOutcome = { status, body };
      if (resolveDownload) resolveDownload(downloadOutcome);
      if (!res.writableEnded) {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      }
    };

    try {
    const cachedFile = cleanId ? await findCachedFile(cleanId) : null;
    if (cachedFile) {
      const ffmpegBin = resolveBinary('ffmpeg');
      if (ffmpegBin) {
        const bitrateMap = { '0': '320k', '2': '256k', '4': '192k', '5': '128k' };
        const bitrate = bitrateMap[safeQuality] || '320k';
        let ffmpegArgs;
        if (coverTmp && ext === 'mp3') {
          ffmpegArgs = ['-y'];
          if (start !== null) ffmpegArgs.push('-ss', String(start));
          if (end !== null) ffmpegArgs.push('-to', String(end));
          ffmpegArgs.push('-i', cachedFile, '-i', coverTmp, '-map', '0:a:0', '-map', '1:v:0', '-c:v', 'mjpeg', '-id3v2_version', '3', '-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)', '-b:a', bitrate, '-metadata', 'title=' + (title || cleanTitle), '-metadata', 'artist=' + (artist || cleanArtist), outPath);
        } else {
          ffmpegArgs = ['-y'];
          if (start !== null) ffmpegArgs.push('-ss', String(start));
          if (end !== null) ffmpegArgs.push('-to', String(end));
          ffmpegArgs.push('-i', cachedFile);
          if (coverTmp && ['m4a', 'flac'].includes(ext)) {
            ffmpegArgs.push('-i', coverTmp, '-map', '0:a:0', '-map', '1:v:0', '-c:v', 'mjpeg', '-disposition:v:0', 'attached_pic');
          }
          if (['mp3', 'm4a', 'opus', 'ogg'].includes(ext)) {
            ffmpegArgs.push('-b:a', bitrate);
          }
          ffmpegArgs.push('-metadata', `title=${title || cleanTitle}`);
          ffmpegArgs.push('-metadata', `artist=${artist || cleanArtist}`);
          ffmpegArgs.push(outPath);
        }

        let ffmpegProc = null;
        res.on('close', () => {
          if (coverTmp) {
            try { fs.unlinkSync(coverTmp); } catch (_) {}
          }
          if (!res.writableEnded && ffmpegProc) {
            try { ffmpegProc.kill('SIGKILL'); } catch (_) {}
            try { fs.unlinkSync(outPath); } catch (_) {}
          }
        });

        try {
          await new Promise((resolve, reject) => {
            ffmpegProc = spawn(ffmpegBin, ffmpegArgs, { windowsHide: true });
            ffmpegProc.on('close', code => {
              if (code === 0) resolve();
              else reject(new Error(`ffmpeg exited with code ${code}`));
            });
            ffmpegProc.on('error', reject);
          });
          invalidateDownloadsIndex();
          return sendDownloadResponse(200, isRaw ? {
            success: true,
            tempName: tempName
          } : {
            success: true,
            filename: outFilename,
            directory: downloadsDir
          });
        } catch (cachedErr) {
          try { await fs.promises.unlink(outPath); } catch (_) {}
        }
      }
    }

    const targetDir = isRaw ? tmpDir : downloadsDir;
    const beforeFiles = new Set(await fs.promises.readdir(targetDir).catch(() => []));
    let child = null;

    async function cleanupPartial() {
      try {
        const files = await fs.promises.readdir(targetDir);
        const prefix = isRaw ? tempName.replace(/\.wav$/, '') : `${cleanArtist} - ${cleanTitle}.`;
        for (const f of files) {
          if (beforeFiles.has(f)) continue;
          if (!f.startsWith(prefix)) continue;
          const lower = f.toLowerCase();
          if (
            lower.endsWith('.part') ||
            lower.endsWith('.ytdl') ||
            lower.endsWith('.temp') ||
            f === outFilename ||
            !res.writableEnded
          ) {
            try { await fs.promises.unlink(path.join(targetDir, f)); } catch (_) {}
          }
        }
      } catch (_) {}
    }

    res.on('close', () => {
      if (coverTmp) {
        try { fs.unlinkSync(coverTmp); } catch (_) {}
      }
      if (!res.writableEnded && child) {
        try { child.kill('SIGKILL'); } catch (e) {}
        cleanupPartial();
      }
    });

    const baseName = isRaw ? tempName.replace(/\.wav$/, '') : `${cleanArtist} - ${cleanTitle}`;
    const videoId = cleanId;

    const coverFormats = ['mp3', 'm4a', 'flac', 'opus', 'ogg'];
    const canCarryCover = !isRaw && coverFormats.includes(ext);

    const args = [
      '--no-playlist',
      '--no-check-certificates',
      '--no-warnings',
      '-x',
      '--audio-format', ext,
      '--audio-quality', safeQuality,
      '--embed-metadata',
      '-o', tempTemplate,
      '--extractor-args', YT_EXTRACTOR_ARGS,
    ];
    if (canCarryCover) {
      args.push('--embed-thumbnail', '--convert-thumbnails', 'jpg');
    }
    if (trimArgs.length) {
      args.push(...trimArgs);
    }
    args.push('--', targetUrl);

    async function finalizeDownloadSuccess() {
      if (!isRaw) {
        await cleanupDownloadArtifacts(downloadsDir, beforeFiles, baseName, videoId, ext, true);
        invalidateDownloadsIndex();
        if (coverTmp && ['mp3', 'm4a', 'flac'].includes(ext) && fs.existsSync(outPath)) {
          try {
            const embedTmp = outPath + '.cover.' + ext;
            const bitrateMap = { '0': '320k', '2': '256k', '4': '192k', '5': '128k' };
            const bitrate = bitrateMap[safeQuality] || '320k';
            const ffmpegBin = resolveBinary('ffmpeg');
            if (ffmpegBin) {
              let embedArgs;
              if (ext === 'mp3') {
                embedArgs = ['-y', '-i', outPath, '-i', coverTmp, '-map', '0:a:0', '-map', '1:v:0', '-c:v', 'mjpeg', '-id3v2_version', '3', '-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)', '-b:a', bitrate, '-metadata', 'title=' + (title || cleanTitle), '-metadata', 'artist=' + (artist || cleanArtist), embedTmp];
              } else {
                embedArgs = ['-y', '-i', outPath, '-i', coverTmp, '-map', '0:a:0', '-map', '1:v:0', '-c:v', 'mjpeg', '-disposition:v:0', 'attached_pic'];
                if (['m4a', 'opus', 'ogg'].includes(ext)) embedArgs.push('-b:a', bitrate);
                embedArgs.push('-metadata', 'title=' + (title || cleanTitle), '-metadata', 'artist=' + (artist || cleanArtist), embedTmp);
              }
              await new Promise((resolve, reject) => {
                const proc = spawn(ffmpegBin, embedArgs, { windowsHide: true });
                proc.on('close', code => (code === 0 ? resolve() : reject(new Error('ffmpeg failed ' + code))));
                proc.on('error', reject);
              });
              await fs.promises.rename(embedTmp, outPath);
            }
          } catch (_) {
            try { if (fs.existsSync(outPath + '.cover.' + ext)) await fs.promises.unlink(outPath + '.cover.' + ext); } catch (_) {}
          }
        }
      }
      return sendDownloadResponse(200, isRaw ? {
        success: true,
        tempName: tempName
      } : {
        success: true,
        filename: outFilename,
        directory: downloadsDir
      });
    }

    try {
      await executeYtDlp(args, 60000, { onChild: c => { child = c; } });
      return finalizeDownloadSuccess();
    } catch (err) {
      try { logger.error('Download primary failed: ' + (title || trackUrl), err); } catch (_) {}
      if (res.writableEnded) {
        sendDownloadResponse(500, { success: false, error: err.message });
        return;
      }

      const errMsg = (err && (err.message || String(err))) || '';
      const isRetryable = /403|not a bot|sign in to confirm|drm protected/i.test(errMsg);

      if (isRetryable && (title || artist)) {
        const q = (artist && title) ? `${artist} - ${title}` : (title || artist);
        const isSc = /soundcloud\.com|scsearch/i.test(targetUrl);
        const fallbackTarget = isSc ? `ytsearch1:${q} audio` : `scsearch1:${q}`;
        try {
          const retryArgs = [
            '--no-playlist',
            '--no-check-certificates',
            '--no-warnings',
            '-x',
            '--audio-format', ext,
            '--audio-quality', safeQuality,
            '--embed-metadata',
            '-o', tempTemplate,
            '--extractor-args', YT_EXTRACTOR_ARGS,
          ];
          if (canCarryCover) {
            retryArgs.push('--embed-thumbnail', '--convert-thumbnails', 'jpg');
          }
          if (trimArgs.length) {
            retryArgs.push(...trimArgs);
          }
          retryArgs.push('--', fallbackTarget);

          await executeYtDlp(retryArgs, 60000, { onChild: c => { child = c; } });
          return finalizeDownloadSuccess();
        } catch (retryErr) {
          try { logger.error('Download fallback retry failed: ' + fallbackTarget, retryErr); } catch (_) {}
        }
      }

      if (res.writableEnded) {
        sendDownloadResponse(500, { success: false, error: err.message });
        return;
      }

      try {
        const fallbackArgs = [
          '--no-playlist',
          '--no-check-certificates',
          '--no-warnings',
          '-x',
          '--audio-format', ext,
          '--audio-quality', safeQuality,
          '--embed-metadata',
          '-o', tempTemplate,
          '--extractor-args', YT_EXTRACTOR_ARGS,
        ];
        if (canCarryCover) {
          fallbackArgs.push('--embed-thumbnail', '--convert-thumbnails', 'jpg');
        }
        if (trimArgs.length) {
          fallbackArgs.push(...trimArgs);
        }
        fallbackArgs.push('--', targetUrl);

        await executeYtDlp(fallbackArgs, 60000, { onChild: c => { child = c; } });
        return finalizeDownloadSuccess();
      } catch (e2) {
        if (!isRaw) {
          await cleanupDownloadArtifacts(downloadsDir, beforeFiles, baseName, videoId, ext, false);
        } else {
          await cleanupPartial();
        }
        try { logger.error('Download failure: ' + (title || trackUrl) + ' (' + (e2.message || err.message) + ')', e2); } catch (_) {}
        sendDownloadResponse(500, { success: false, error: e2.message || err.message });
      }
    }
    } finally {
      if (coverTmp) {
        try { await fs.promises.unlink(coverTmp); } catch (_) {}
      }
      if (downloadKey && downloadInFlight.get(downloadKey) === downloadPromise) {
        downloadInFlight.delete(downloadKey);
      }
      if (resolveDownload && !downloadOutcome) {
        resolveDownload({ status: 500, body: { success: false, error: 'Download ended without a result' } });
      }
    }
  }

  function handleTmpFile(req, res, parsedUrl) {
    const fileName = parsedUrl.query.name || '';
    if (!/^[\w .-]+\.wav$/.test(fileName) || fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Invalid file name' }));
    }
    const downloadsDir = getDownloadsDir();
    const filePath = path.join(downloadsDir, '.tmp', fileName);
    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'File not found' }));
    }
    const stat = fs.statSync(filePath);
    res.writeHead(200, {
      'Content-Type': 'audio/wav',
      'Content-Length': stat.size
    });
    const stream = fs.createReadStream(filePath);
    stream.pipe(res);
    req.on('close', () => {
      if (!res.writableEnded) stream.destroy();
    });
  }

  async function handleEncode(req, res, parsedUrl) {
    const sourceName = parsedUrl.query.name || '';
    const title = parsedUrl.query.title || 'untitled';
    const artist = parsedUrl.query.artist || 'unknown artist';
    const format = parsedUrl.query.format || 'mp3';
    const quality = parsedUrl.query.quality || '0';

    const validFormats = ['mp3', 'm4a', 'flac', 'opus', 'wav', 'ogg'];
    const safeFormat = String(format || '').toLowerCase();
    const ext = validFormats.includes(safeFormat) ? safeFormat : 'mp3';
    const bitrateMap = {
      '0': '320k',
      '2': '256k',
      '4': '192k',
      '5': '128k',
    };
    const bitrate = bitrateMap[String(quality)] || '320k';

    let downloadsDir = getDownloadsDir();
    const customDir = parsedUrl.query && parsedUrl.query.customDir;
    if (customDir) {
      try {
        if (!fs.existsSync(customDir)) {
          fs.mkdirSync(customDir, { recursive: true });
        }
        if (fs.existsSync(customDir)) {
          downloadsDir = customDir;
        }
      } catch (_) {}
    }
    const tmpDir = path.join(downloadsDir, '.tmp');
    if (!fs.existsSync(tmpDir)) {
      try { await fs.promises.mkdir(tmpDir, { recursive: true }); } catch (_) {}
    }
    const thumbUrl = parsedUrl.query && parsedUrl.query.thumbnail;
    let coverTmp = null;
    if (thumbUrl) {
      try {
        coverTmp = await downloadCoverTemp(thumbUrl, tmpDir);
      } catch (_) {}
    }
    const cleanTitle = sanitizeFilename(title);
    const cleanArtist = sanitizeFilename(artist);
    const outFilename = `${cleanArtist} - ${cleanTitle}.${ext}`;
    const outPath = path.join(downloadsDir, outFilename);

    const renderTempName = 'render_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8) + '.wav';
    const renderTempPath = path.join(tmpDir, renderTempName);

    const MAX_BODY_SIZE = 500 * 1024 * 1024;
    let receivedBytes = 0;
    let aborted = false;

    const fileWriteStream = fs.createWriteStream(renderTempPath);

    try {
      await new Promise((resolve, reject) => {
        req.on('data', chunk => {
          receivedBytes += chunk.length;
          if (receivedBytes > MAX_BODY_SIZE) {
            aborted = true;
            try { req.destroy(new Error('Payload too large')); } catch (_) {}
            try { fileWriteStream.destroy(); } catch (_) {}
            try { fs.unlinkSync(renderTempPath); } catch (_) {}
            if (!res.writableEnded) {
              res.writeHead(413, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: 'WAV exceeds 300MB limit' }));
            }
            reject(new Error('Payload too large'));
            return;
          }
          fileWriteStream.write(chunk);
        });
        req.on('end', () => {
          fileWriteStream.end(() => resolve());
        });
        req.on('error', err => {
          try { fs.unlinkSync(renderTempPath); } catch (_) {}
          reject(err);
        });
        fileWriteStream.on('error', err => {
          try { fs.unlinkSync(renderTempPath); } catch (_) {}
          reject(err);
        });
      });
    } catch (readErr) {
      if (aborted) return;
      try { fs.unlinkSync(renderTempPath); } catch (_) {}
      if (!res.writableEnded) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: readErr.message || 'Failed to read audio body' }));
      }
      return;
    }

    const ffmpegBin = resolveBinary('ffmpeg');
    if (!ffmpegBin) {
      try { await fs.promises.unlink(renderTempPath); } catch (_) {}
      if (!res.writableEnded) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'ffmpeg not found' }));
      }
      return;
    }

    let ffmpegProc = null;
    res.on('close', () => {
      if (coverTmp) {
        try { fs.unlinkSync(coverTmp); } catch (_) {}
      }
      if (!res.writableEnded && ffmpegProc) {
        try { ffmpegProc.kill('SIGKILL'); } catch (_) {}
        try { fs.unlinkSync(renderTempPath); } catch (_) {}
        try { fs.unlinkSync(outPath); } catch (_) {}
      }
    });

    let ffmpegArgs;
    if (coverTmp && ext === 'mp3') {
      ffmpegArgs = ['-y', '-i', renderTempPath, '-i', coverTmp, '-map', '0:a:0', '-map', '1:v:0', '-c:v', 'mjpeg', '-id3v2_version', '3', '-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)', '-b:a', bitrate, '-metadata', 'title=' + title, '-metadata', 'artist=' + artist, outPath];
    } else {
      ffmpegArgs = ['-y', '-i', renderTempPath];
      if (coverTmp && ['m4a', 'flac'].includes(ext)) {
        ffmpegArgs.push('-i', coverTmp, '-map', '0:a:0', '-map', '1:v:0', '-c:v', 'mjpeg', '-disposition:v:0', 'attached_pic');
      }
      if (['mp3', 'm4a', 'opus', 'ogg'].includes(ext)) {
        ffmpegArgs.push('-b:a', bitrate);
      }
      ffmpegArgs.push('-metadata', `title=${title}`);
      ffmpegArgs.push('-metadata', `artist=${artist}`);
      ffmpegArgs.push(outPath);
    }

    try {
      await new Promise((resolve, reject) => {
        ffmpegProc = spawn(ffmpegBin, ffmpegArgs, { windowsHide: true });
        ffmpegProc.on('close', code => {
          if (code === 0) resolve();
          else reject(new Error(`ffmpeg exited with code ${code}`));
        });
        ffmpegProc.on('error', reject);
      });

      invalidateDownloadsIndex();
      if (!res.writableEnded) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          success: true,
          filename: outFilename,
          directory: downloadsDir
        }));
      }
    } catch (err) {
      try { logger.error('Encode failure: ' + (title || sourceName) + ' (' + err.message + ')', err); } catch (_) {}
      try { await fs.promises.unlink(outPath); } catch (_) {}
      if (!res.writableEnded) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: err.message || 'Encoding failed' }));
      }
    } finally {
      if (coverTmp) {
        try { await fs.promises.unlink(coverTmp); } catch (_) {}
      }
      try { await fs.promises.unlink(renderTempPath); } catch (_) {}
      if (sourceName && /^[\w .-]+\.wav$/.test(sourceName)) {
        try { await fs.promises.unlink(path.join(tmpDir, sourceName)); } catch (_) {}
      }
    }
  }


  return {
    handleDownload,
    handleTmpFile,
    handleEncode
  };
}

module.exports = { createDownloadEncodeRoutes };
