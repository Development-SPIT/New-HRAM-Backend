import { IsNotEmpty, IsString, IsEmail, IsOptional } from 'class-validator';

export class CreateSupportTicketDto {
  @IsEmail({}, { message: 'Invalid email format' })
  @IsOptional()
  email?: string;

  @IsString()
  @IsNotEmpty({ message: 'Subject is required' })
  subject: string;

  @IsString()
  @IsNotEmpty({ message: 'Category is required' })
  category: string;

  @IsString()
  @IsNotEmpty({ message: 'Priority is required' })
  priority: string;

  @IsString()
  @IsNotEmpty({ message: 'Description is required' })
  description: string;
}
