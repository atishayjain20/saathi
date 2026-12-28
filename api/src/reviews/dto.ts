import { Transform } from 'class-transformer';
import { IsInt, IsString, Max, MaxLength, Min } from 'class-validator';
import { Optional, trim } from '../common/validation';

export class CreateReviewDto {
  @IsInt()
  @Min(1)
  @Max(5)
  stars: number;

  // Read only by the Saathi team. The contact-details check runs in ReviewsService.
  @Optional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  comment?: string;
}
