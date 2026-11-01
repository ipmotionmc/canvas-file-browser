import { promises as fs } from 'node:fs'
import { extname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { MediaCredentials } from './credentials'
import type { MediaReference } from './contracts'

export interface ReferenceStore { stage(ref:MediaReference):Promise<{url:string;cleanup():Promise<void>}> }
export class R2ReferenceStore implements ReferenceStore {
  constructor(private config:NonNullable<MediaCredentials['storage']>) {}
  async stage(ref:MediaReference) {
    const {accountId,accessKeyId,secretAccessKey,bucket}=this.config
    const client=new S3Client({region:'auto',endpoint:`https://${accountId}.r2.cloudflarestorage.com`,credentials:{accessKeyId,secretAccessKey}})
    const key='canvas-media-temporary/'+randomUUID()+extname(ref.path)
    try {
      await client.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:await fs.readFile(ref.path),ContentType:ref.mime}))
      const url=await getSignedUrl(client,new GetObjectCommand({Bucket:bucket,Key:key}),{expiresIn:3600})
      return {url,cleanup:async()=>{try {await client.send(new DeleteObjectCommand({Bucket:bucket,Key:key}))} finally {client.destroy()}}}
    } catch(error) {client.destroy();throw error}
  }
}
