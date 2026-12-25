import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from "typeorm";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from "class-validator";

export enum SupportTicketStatus {
  OPEN = "open",
  IN_PROGRESS = "in_progress",
  RESOLVED = "resolved",
  CLOSED = "closed",
}

@Entity("support_tickets")
export class SupportTicket {
  // ---------------- PRIMARY ----------------

  @ApiProperty()
  @PrimaryGeneratedColumn({ name: "ticket_id" })
  ticketId: number;

  // ---------------- TICKET CODE ----------------

  @ApiProperty({
    maxLength: 30,
  })
  @IsString()
  @IsNotEmpty({ message: "Support ticket ID is required" })
  @Length(3, 30, { message: "Support ticket ID must be between 3 and 30 characters" })
  @Column({
    name: "support_ticket_id",
    type: "varchar",
    length: 30,
    nullable: false,
    unique: true,
  })
  supportTicketId: string;

  // ---------------- USER DETAILS ----------------

  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: "Name is required" })
  @MaxLength(255)
  @Column({ type: "varchar", length: 255, nullable: false })
  name: string;

  @ApiProperty()
  @IsEmail({}, { message: "Invalid email format" })
  @IsNotEmpty({ message: "Email is required" })
  @MaxLength(255)
  @Column({ type: "varchar", length: 255, nullable: false })
  email: string;

  // ---------------- ISSUE DETAILS ----------------

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  @Column({ type: "varchar", length: 255, nullable: false })
  subject: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Column({ type: "varchar", length: 100, nullable: false })
  category: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  @Column({ type: "varchar", length: 50, nullable: false })
  priority: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @Column("text", { nullable: false })
  description: string;

  // ---------------- STATUS ----------------

  @ApiProperty({
    enum: SupportTicketStatus,
  })
  @IsEnum(SupportTicketStatus, {
    message: "Status must be open, in_progress, resolved or closed",
  })
  @Column({
    type: "varchar",
    length: 50,
    default: SupportTicketStatus.OPEN,
  })
  status: SupportTicketStatus;

  // ---------------- ATTACHMENTS ----------------
  // DB supports only single varchar(255)
  // If you want multiple attachments, DB must change to jsonb or text[]

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  @Column({
    type: "varchar",
    length: 255,
    nullable: true,
  })

  // ---------------- USER LINK ----------------

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt({ message: "user_id must be numeric" })
  @Column({ type: "int", nullable: true, name: "user_id" })
  userId?: number;

  // ---------------- FLAGS ----------------

  @ApiProperty()
  @Column({ type: "smallint", default: 1 })
  is_active: number;

  @ApiProperty()
  @Column({ type: "smallint", default: 0 })
  is_deleted: number;

  // ---------------- TIMESTAMPS ----------------

  @ApiProperty()
  @CreateDateColumn({
    name: "created_at",
    type: "timestamp",
    default: () => "CURRENT_TIMESTAMP",
  })
  createdAt: Date;

  @ApiProperty()
  @UpdateDateColumn({
    name: "updated_at",
    type: "timestamp",
    default: () => "CURRENT_TIMESTAMP",
  })
  updatedAt: Date;


  @Column({ type: 'text', array: true, nullable: true })
attachments?: string[];

}
