// @vitest-environment node
import {beforeEach,it,expect,vi} from 'vitest';
const h=vi.hoisted(()=>({send:vi.fn(),sign:vi.fn()}));
vi.mock('@aws-sdk/client-s3',async original=>({...await original<typeof import('@aws-sdk/client-s3')>(),S3Client:class{send=h.send;}}));
vi.mock('@aws-sdk/s3-request-presigner',()=>({getSignedUrl:h.sign}));
import {readEvidencePdf,archiveEvidence,archivedEvidenceDownload} from '../../amplify/functions/communications/archivedEvidence';
beforeEach(()=>{vi.clearAllMocks();process.env.DOCUMENT_BUCKET='private';const bytes=Buffer.from('%PDF-1.7 retained evidence');h.send.mockResolvedValue({ContentLength:bytes.length,ETag:'etag',Body:{transformToByteArray:async()=>bytes}});h.sign.mockResolvedValue('https://example.invalid/retained');});
it('freezes reviewed bytes with create-only writes and a content digest',async()=>{const source=await readEvidencePdf('documents/ACCOUNT/a/d/source.pdf');const archived=await archiveEvidence('a','quote','documents/ACCOUNT/a/d/source.pdf',source);expect(archived.sha256).toMatch(/^[a-f0-9]{64}$/);expect(h.send.mock.calls[1][0].input).toMatchObject({IfNoneMatch:'*',ContentType:'application/pdf',Key:`private-evidence/a/quote/${source.sha256}.pdf`});await expect(archivedEvidenceDownload('b',archived)).rejects.toThrow('unavailable');});
it('refuses oversized or incomplete sources',async()=>{h.send.mockResolvedValue({ContentLength:21*1024*1024,ETag:'etag',Body:{transformToByteArray:vi.fn()}});await expect(readEvidencePdf('key')).rejects.toThrow('20 MB');h.send.mockResolvedValue({ContentLength:5,ETag:'etag',Body:{transformToByteArray:async()=>new Uint8Array([1])}});await expect(readEvidencePdf('key')).rejects.toThrow('complete PDF');});
