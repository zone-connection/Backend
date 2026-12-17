import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary, type UploadApiResponse } from 'cloudinary';
import sharp from 'sharp';
import { IMAGE_MAX_BYTES, DOCUMENT_MAX_BYTES, DOCUMENT_MIMES } from './media.constants';

const SHARP_FORMATS = new Set(['jpeg', 'png', 'webp']);

export type UploadedMedia = {
  url: string;
  publicId: string;
};

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);
  private configured = false;

  constructor(private readonly config: ConfigService) {}

  async uploadImage(params: {
    buffer: Buffer;
    mimetype: string;
    folder: string;
    maxWidth: number;
    maxHeight: number;
    fit?: 'inside' | 'cover';
    publicId?: string;
    minSide?: number;
  }): Promise<UploadedMedia> {
    this.ensureConfigured();
    if (params.buffer.length > IMAGE_MAX_BYTES) {
      throw new BadRequestException('A imagem deve ter no máximo 5 MB.');
    }

    const fit = params.fit ?? 'inside';
    let processed: Buffer;
    try {
      const meta = await sharp(params.buffer, {
        failOn: 'none',
        animated: false,
      }).metadata();
      const format = meta.format;
      if (!format || !SHARP_FORMATS.has(format)) {
        throw new BadRequestException('Envie uma imagem JPG, PNG ou WebP.');
      }
      const minSide = params.minSide;
      if (minSide) {
        const width = meta.width ?? 0;
        const height = meta.height ?? 0;
        if (width < minSide || height < minSide) {
          throw new BadRequestException(
            `A imagem deve ter pelo menos ${minSide} × ${minSide} pixels.`,
          );
        }
      }
      processed = await sharp(params.buffer, {
        failOn: 'none',
        animated: false,
      })
        .rotate()
        .resize(params.maxWidth, params.maxHeight, {
          fit,
          withoutEnlargement: fit !== 'cover',
        })
        .webp({ quality: 82 })
        .toBuffer();
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      this.logger.warn(
        `Imagem rejeitada (${params.mimetype}): ${this.errorMessage(error)}`,
      );
      throw new BadRequestException('Arquivo de imagem inválido.');
    }

    try {
      const result = await new Promise<UploadApiResponse>((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            folder: params.folder,
            resource_type: 'image',
            public_id: params.publicId,
            unique_filename: !params.publicId,
            overwrite: Boolean(params.publicId),
            invalidate: Boolean(params.publicId),
          },
          (error, uploaded) => {
            if (error || !uploaded) {
              reject(error ?? new Error('Falha no upload da imagem.'));
              return;
            }
            resolve(uploaded);
          },
        );
        stream.end(processed);
      });

      const url = result.secure_url?.trim();
      const publicId = result.public_id?.trim();
      if (!url || !publicId) {
        throw new ServiceUnavailableException(
          'O Cloudinary não retornou a URL da imagem.',
        );
      }
      return { url, publicId };
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      this.logger.error(
        `Falha no upload Cloudinary: ${this.errorMessage(error)}`,
      );
      throw new ServiceUnavailableException(
        this.cloudinaryFailureMessage(error),
      );
    }
  }

  async uploadRaw(params: {
    buffer: Buffer;
    mimetype: string;
    filename: string;
    folder: string;
    publicId?: string;
  }): Promise<UploadedMedia> {
    this.ensureConfigured();
    if (params.buffer.length > DOCUMENT_MAX_BYTES) {
      throw new BadRequestException('O arquivo deve ter no máximo 15 MB.');
    }
    const mime = (params.mimetype || '').toLowerCase();
    const name = (params.filename || '').toLowerCase();
    const allowed =
      DOCUMENT_MIMES.includes(mime as (typeof DOCUMENT_MIMES)[number]) ||
      name.endsWith('.pdf') ||
      name.endsWith('.doc') ||
      name.endsWith('.docx');
    if (!allowed) {
      throw new BadRequestException('Envie um PDF ou Word (.doc / .docx).');
    }
    try {
      const result = await new Promise<UploadApiResponse>((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            folder: params.folder,
            resource_type: 'raw',
            public_id: params.publicId,
            unique_filename: !params.publicId,
            overwrite: Boolean(params.publicId),
            invalidate: Boolean(params.publicId),
            filename_override: params.filename,
            use_filename: true,
          },
          (error, uploaded) => {
            if (error || !uploaded) {
              reject(error ?? new Error('Falha no upload do arquivo.'));
              return;
            }
            resolve(uploaded);
          },
        );
        stream.end(params.buffer);
      });
      const url = result.secure_url?.trim();
      const publicId = result.public_id?.trim();
      if (!url || !publicId) {
        throw new ServiceUnavailableException(
          'O Cloudinary não retornou a URL do arquivo.',
        );
      }
      return { url, publicId };
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      if (error instanceof BadRequestException) throw error;
      this.logger.error(
        `Falha no upload Cloudinary (raw): ${this.errorMessage(error)}`,
      );
      throw new ServiceUnavailableException(
        this.cloudinaryFailureMessage(error),
      );
    }
  }

  /** Arquivo, foto ou vídeo de treinamento. */
  async uploadAsset(params: {
    buffer: Buffer;
    mimetype: string;
    filename: string;
    folder: string;
  }): Promise<UploadedMedia> {
    this.ensureConfigured();
    const name = (params.filename || '').toLowerCase();
    const mime = (params.mimetype || '').toLowerCase();
    const video =
      mime.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/.test(name);
    const image =
      mime.startsWith('image/') || /\.(jpe?g|png|webp|gif)$/.test(name);
    const document =
      /\.(pdf|docx?|xlsx?|pptx?|txt|zip)$/.test(name) ||
      mime === 'application/pdf' ||
      mime === 'application/msword' ||
      mime === 'application/vnd.ms-powerpoint' ||
      mime === 'application/vnd.ms-excel' ||
      mime.includes('officedocument') ||
      mime.includes('wordprocessingml') ||
      mime.includes('presentationml') ||
      mime.includes('spreadsheetml') ||
      mime === 'text/plain' ||
      mime === 'application/zip';
    if (!video && !image && !document) {
      throw new BadRequestException(
        'Envie uma foto (JPG, PNG, WEBP, GIF), um vídeo (MP4, WEBM, MOV) ou um arquivo (PDF, Word, Excel, PowerPoint, TXT ou ZIP).',
      );
    }
    const max = video ? 40 * 1024 * 1024 : 15 * 1024 * 1024;
    if (params.buffer.length > max) {
      throw new BadRequestException(
        video
          ? 'O vídeo deve ter no máximo 40 MB.'
          : 'O arquivo deve ter no máximo 15 MB.',
      );
    }
    try {
      const result = await new Promise<UploadApiResponse>((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            folder: params.folder,
            resource_type: video ? 'video' : image ? 'image' : 'raw',
            unique_filename: true,
            filename_override: params.filename,
            use_filename: true,
          },
          (error, uploaded) => {
            if (error || !uploaded) {
              reject(error ?? new Error('Falha no upload do arquivo.'));
              return;
            }
            resolve(uploaded);
          },
        );
        stream.end(params.buffer);
      });
      const url = result.secure_url?.trim();
      const publicId = result.public_id?.trim();
      if (!url || !publicId) {
        throw new ServiceUnavailableException(
          'O Cloudinary não retornou a URL do arquivo.',
        );
      }
      return { url, publicId };
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      if (error instanceof BadRequestException) throw error;
      this.logger.error(
        `Falha no upload Cloudinary (asset): ${this.errorMessage(error)}`,
      );
      throw new ServiceUnavailableException(
        this.cloudinaryFailureMessage(error),
      );
    }
  }

  async destroyRaw(publicId: string | null | undefined): Promise<void> {
    const id = publicId?.trim();
    if (!id) return;
    try {
      this.ensureConfigured();
      await cloudinary.uploader.destroy(id, { resource_type: 'raw' });
    } catch (error) {
      this.logger.warn(
        `Não foi possível remover o arquivo ${id} no Cloudinary: ${this.errorMessage(error)}`,
      );
    }
  }

  async destroy(publicId: string | null | undefined): Promise<void> {
    const id = publicId?.trim();
    if (!id) return;
    try {
      this.ensureConfigured();
      await cloudinary.uploader.destroy(id, { resource_type: 'image' });
    } catch (error) {
      this.logger.warn(
        `Não foi possível remover a imagem ${id} no Cloudinary: ${this.errorMessage(error)}`,
      );
    }
  }

  async destroyMany(publicIds: Array<string | null | undefined>): Promise<void> {
    await Promise.all(publicIds.map((id) => this.destroy(id)));
  }

  /** Baixa um arquivo do Cloudinary. O link público devolve 401 no navegador. */
  async downloadDelivery(url: string): Promise<{
    buffer: Buffer;
    contentType: string;
    filename: string;
  }> {
    this.ensureConfigured();
    const filename = decodeURIComponent(
      url.split('?')[0]?.split('/').pop() || 'arquivo',
    );
    let lastStatus = 0;
    for (const target of this.deliveryCandidates(url)) {
      const response = await fetch(target, { redirect: 'follow' });
      if (!response.ok) {
        lastStatus = response.status;
        continue;
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      const contentType =
        response.headers.get('content-type')?.split(';')[0]?.trim() ||
        'application/octet-stream';
      if (contentType.includes('json') || contentType.includes('html')) {
        lastStatus = response.status;
        continue;
      }
      return { buffer, contentType, filename };
    }
    this.logger.warn(
      `Cloudinary recusou o arquivo (${lastStatus || 'sem resposta'}) ${url}`,
    );
    throw new ServiceUnavailableException(
      'Não foi possível abrir o arquivo do treinamento.',
    );
  }

  private deliveryCandidates(url: string): string[] {
    const parsed = this.parseDeliveryUrl(url);
    const candidates = [url];
    if (!parsed) return candidates;
    const { resourceType, publicId } = parsed;
    const dot = publicId.lastIndexOf('.');
    const format = dot > 0 ? publicId.slice(dot + 1) : '';
    const idWithoutFormat = format ? publicId.slice(0, dot) : publicId;
    candidates.push(
      cloudinary.url(publicId, {
        resource_type: resourceType,
        type: 'upload',
        sign_url: true,
        secure: true,
      }),
    );
    if (format) {
      candidates.push(
        cloudinary.utils.private_download_url(idWithoutFormat, format, {
          resource_type: resourceType,
          type: 'upload',
          attachment: true,
          expires_at: Math.floor(Date.now() / 1000) + 120,
        }),
      );
      candidates.push(
        cloudinary.utils.private_download_url(publicId, format, {
          resource_type: resourceType,
          type: 'upload',
          attachment: true,
          expires_at: Math.floor(Date.now() / 1000) + 120,
        }),
      );
    }
    return [...new Set(candidates)];
  }

  private parseDeliveryUrl(url: string): {
    resourceType: 'raw' | 'image' | 'video';
    publicId: string;
  } | null {
    const match = url.match(
      /res\.cloudinary\.com\/[^/]+\/(raw|image|video)\/upload\/(?:s--[^/]+--\/)?(?:v\d+\/)?(.+)$/i,
    );
    if (!match) return null;
    return {
      resourceType: match[1].toLowerCase() as 'raw' | 'image' | 'video',
      publicId: decodeURIComponent(match[2].split('?')[0]),
    };
  }

  folder(
    tenantId: string,
    kind: 'empreendimentos' | 'construtoras' | 'avatars' | 'imoveis' | 'tenants' | 'categorias-site',
    id: string,
  ) {
    return `crm/${tenantId}/${kind}/${id}`;
  }

  requireDocument(file?: Express.Multer.File): Express.Multer.File {
    if (!file?.buffer?.length) {
      throw new BadRequestException('Envie um PDF ou Word (.doc / .docx).');
    }
    return file;
  }

  requireFile(file?: Express.Multer.File): Express.Multer.File {
    if (!file?.buffer?.length) {
      throw new BadRequestException('Envie uma imagem JPG, PNG ou WebP.');
    }
    return file;
  }

  private ensureConfigured() {
    if (this.configured) return;
    const cloudName = this.config.get<string>('CLOUDINARY_CLOUD_NAME')?.trim();
    const apiKey = this.config.get<string>('CLOUDINARY_API_KEY')?.trim();
    const apiSecret = this.config.get<string>('CLOUDINARY_API_SECRET')?.trim();
    if (!cloudName || !apiKey || !apiSecret) {
      const missing = [
        !cloudName ? 'CLOUDINARY_CLOUD_NAME' : null,
        !apiKey ? 'CLOUDINARY_API_KEY' : null,
        !apiSecret ? 'CLOUDINARY_API_SECRET' : null,
      ].filter(Boolean);
      this.logger.error(
        `Cloudinary incompleto no servidor. Faltando: ${missing.join(', ')}.`,
      );
      throw new ServiceUnavailableException(
        `Upload de imagens não está configurado. No Dokploy, defina ${missing.join(', ')} e faça um novo deploy.`,
      );
    }
    cloudinary.config({
      cloud_name: cloudName,
      api_key: apiKey,
      api_secret: apiSecret,
      secure: true,
    });
    this.configured = true;
  }

  private cloudinaryFailureMessage(error: unknown): string {
    const code = this.httpCode(error);
    if (code === 401 || code === 403) {
      return 'Credenciais do Cloudinary inválidas. No Dokploy, confira CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY e CLOUDINARY_API_SECRET e faça um novo deploy.';
    }
    return 'Não foi possível enviar a imagem. No Dokploy, confira CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY e CLOUDINARY_API_SECRET e faça um novo deploy.';
  }

  private httpCode(error: unknown): number | null {
    if (!error || typeof error !== 'object') return null;
    const rec = error as Record<string, unknown>;
    const nested =
      rec.error && typeof rec.error === 'object'
        ? (rec.error as Record<string, unknown>)
        : rec;
    const code = nested.http_code ?? rec.http_code;
    return typeof code === 'number' ? code : null;
  }

  private errorMessage(error: unknown): string {
    if (error && typeof error === 'object') {
      const rec = error as Record<string, unknown>;
      const nested =
        rec.error && typeof rec.error === 'object'
          ? (rec.error as Record<string, unknown>)
          : null;
      const message = nested?.message ?? rec.message ?? rec.error;
      if (typeof message === 'string' && message.trim()) return message.trim();
    }
    return error instanceof Error ? error.message : 'erro desconhecido';
  }
}
