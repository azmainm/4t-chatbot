import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsNumber,
  Min,
  Max,
  MaxLength,
} from 'class-validator';

/** Longest question accepted; the CRM's own limit is 3,000 characters. */
export const MAX_QUERY_LENGTH = 4000;
const MAX_NAME_LENGTH = 100;

export class ChatQueryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_QUERY_LENGTH)
  query: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_NAME_LENGTH)
  businessId: string;

  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(10)
  topK?: number;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_NAME_LENGTH)
  collectionName?: string;
}

export class RetrieveDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_QUERY_LENGTH)
  query: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_NAME_LENGTH)
  businessId: string;

  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(20)
  topK?: number;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_NAME_LENGTH)
  collectionName?: string;
}
