import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

const SAFE_SCHEMA_RE = /^(public|org_[A-Za-z0-9_]+)$/;

@Injectable()
export class DatabaseService {
  constructor(private readonly dataSource: DataSource) {}

  // Method to set schema dynamically
  async setSchema(schemaName: string): Promise<void> {
    if (!schemaName) {
      throw new Error('Schema name is required.');
    }

    const trimmed = String(schemaName).trim();
    if (!SAFE_SCHEMA_RE.test(trimmed)) {
      throw new Error('Invalid schema name.');
    }

    // Set search path to the validated, quoted schema identifier
    await this.dataSource.query(`SET search_path TO "${trimmed}"`);
  }
}
