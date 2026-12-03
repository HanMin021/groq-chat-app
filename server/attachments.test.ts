import { describe, expect, it } from 'vitest';
import { MAX_FILE_BYTES, checkFile, cleanFileName, downloadHeader } from './attachments.js';

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const pdf = Buffer.from('%PDF-1.7 test');

describe('checkFile', () => {
  it('accepts allowed files and takes the type from the extension', () => {
    expect(checkFile('screen.PNG', png)).toEqual({ ok: true, fileName: 'screen.PNG', contentType: 'image/png' });
    expect(checkFile('invoice.pdf', pdf)).toMatchObject({ ok: true, contentType: 'application/pdf' });
    expect(checkFile('error.log', Buffer.from('boom'))).toMatchObject({ ok: true, contentType: 'text/plain' });
  });

  it('refuses kinds of file that could run code', () => {
    for (const name of ['page.html', 'logo.svg', 'run.exe', 'script.js', 'files.zip', 'noextension']) {
      expect(checkFile(name, Buffer.from('x')).ok).toBe(false);
    }
  });

  it('refuses a file whose content does not match its name', () => {
    const r = checkFile('photo.png', Buffer.from('<script>alert(1)</script>'));
    expect(r).toEqual({ ok: false, error: 'This file is not a real .png file.' });
  });

  it('refuses empty and too large files', () => {
    expect(checkFile('a.txt', Buffer.alloc(0)).ok).toBe(false);
    const big = Buffer.alloc(MAX_FILE_BYTES + 1, 0x20);
    expect(checkFile('a.txt', big)).toEqual({ ok: false, error: 'A file can be up to 5 MB.' });
  });
});

describe('cleanFileName', () => {
  it('drops folders and unsafe characters', () => {
    expect(cleanFileName('C:\\Users\\me\\report.pdf')).toBe('report.pdf');
    expect(cleanFileName('../../etc/passwd.txt')).toBe('passwd.txt');
    expect(cleanFileName('bad\u0000"name"?.txt')).toBe('badname.txt');
  });

  it('shortens very long names but keeps the extension', () => {
    const name = cleanFileName(`${'a'.repeat(300)}.pdf`);
    expect(name).toHaveLength(150);
    expect(name.endsWith('.pdf')).toBe(true);
  });
});

describe('downloadHeader', () => {
  it('always downloads, and keeps non-English names', () => {
    const h = downloadHeader('laporan "bulan" ç.pdf');
    expect(h.startsWith('attachment; ')).toBe(true);
    expect(h).toContain("filename*=UTF-8''laporan%20%22bulan%22%20%C3%A7.pdf");
    expect(h).toContain('filename="laporan _bulan_ _.pdf"');
  });
});
