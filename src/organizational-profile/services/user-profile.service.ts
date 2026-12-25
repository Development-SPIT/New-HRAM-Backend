import { BadRequestException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { safeErrorMessage } from 'src/common/errors/safe-error-message';
import { RedisService } from 'src/common/redis/redis.service';
import { Branch } from '../entity/branches.entity';
import { User } from '../entity/organizational-user.entity';
import { CasbinRule } from '../entity/policy-builder/casbin-rule.entity';

/** The signed-in user's own profile, theme and favourite menus. */
@Injectable()
export class UserProfileService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly redisService: RedisService,

    @InjectRepository(User)
    private readonly userRepository: Repository<User>,

    @InjectRepository(Branch)
    private readonly branchRepository: Repository<Branch>,
  ) {}

  async fetchSingleUsersProfile(user_id: number) {
    if (!user_id) throw new BadRequestException('User ID is required');

    try {
      const user = await this.userRepository.findOne({
        where: { user_id, is_active: 1, is_deleted: 0 },
        relations: [
          'user_role',
          'user_branch',
          'user_designation',
          'user_department',
          'userLogintable',
        ],
      });

      if (!user) {
        return {
          status: 404,
          message: `User with ID ${user_id} not found or inactive`,
          data: null,
        };
      }

      // ✅ Fetch only required branch fields
      // Empty branch_access means all branches, so list every active one.
      const branchQuery = this.branchRepository
        .createQueryBuilder('branch')
        .select(['branch.branch_id', 'branch.branch_name'])
        .where('branch.is_active = 1 AND branch.is_deleted = 0')
        .orderBy('branch.branch_name', 'ASC');
      if (user.branch_access?.length) {
        branchQuery.andWhere('branch.branch_id = ANY(:branchIds)', {
          branchIds: user.branch_access,
        });
      }
      const branchAccess = await branchQuery.getMany();

      // ✅ Casbin permissions
      const casbinRules = await this.dataSource
        .getRepository(CasbinRule)
        .createQueryBuilder('cr')
        .leftJoin('modules', 'module', 'module.id = CAST(cr.v1 AS INTEGER)')
        .where('cr.v0 = :role', { role: user.role_id.toString() })
        .andWhere('cr.isAllowed = true')
        .select(['cr.v1 AS module_id', 'module.module_name AS module_name'])
        .getRawMany();

      const permissions = [
        ...new Set(casbinRules.map((r: any) => r.module_name).filter(Boolean)),
      ];

      // ✅ Final response (NA-3929: strip password hashes, OTP, and refresh token)
      const { password: _userPassword, userLogintable, ...safeUser } =
        user as any;
      const safeLogin = userLogintable
        ? (() => {
            const {
              password: _loginPassword,
              otp: _otp,
              otp_expiry: _otpExpiry,
              refreshToken: _refreshToken,
              ...rest
            } = userLogintable as any;
            return rest;
          })()
        : userLogintable;

      const formattedUser = {
        ...safeUser,
        userLogintable: safeLogin,
        branch_access: branchAccess.map((b) => ({
          branch_id: b.branch_id,
          branch_name: b.branch_name,
        })),
        permissions,
      };

      return {
        status: 200,
        message: 'User fetched successfully',
        data: formattedUser,
      };
    } catch (error) {
      console.error('Error in fetchSingleUsersProfile:', error);
      return {
        status: 500,
        message: 'An error occurred while fetching the user',
        error: safeErrorMessage(error),
      };
    }
  }

  async saveAndUpdateUserProfileImage(
    userId: number,
    file: Express.Multer.File,
  ) {
    try {
      // The file was already checked and saved into the caller's own
      // organization folder by TenantFileInterceptor.
      const dbPath = (file as any)?.storedPath;
      if (!dbPath) {
        throw new BadRequestException('No valid image was received.');
      }

      // ✅ update profile_image in users table
      await this.userRepository.update(
        { user_id: userId },
        { profile_image: dbPath },
      );

      // ======================
      // REDIS UPDATE (REUSABLE)
      // ======================
      await this.redisService.delByPattern('organization-users:*');

      return {
        status: HttpStatus.OK,
        message: 'Profile image updated successfully',
        data: { profile_image: dbPath },
      };
    } catch (error) {
      console.error('Error uploading profile image:', error);
      throw error;
    }
  }

  // ========================================================
  // THEME PREFERANCES
  // ========================================================
  async updateThemePreferences(payload: any, userId: number) {
    try {

      await this.userRepository.update(
        {
          user_id: userId,
        },
        {
          theme_preferences: payload,
        },
      );

      return await this.userRepository.findOne({
        where: {
          user_id: userId,
        },
      });
    } catch (error) {
      console.error(error);

      throw new Error('Failed to update theme preferences');
    }
  }

  // Sidebar ad favourate to user table coloumn
  async addFavourateMenuToUser(
    payload: { favorites: string[] },
    userId: number,
  ) {
    try {
      // const user = await this.dataSource.getRepository(User)
      const user = await this.userRepository.findOne({
        where: { user_id: userId },
      });
      if (!user) throw new Error('User not found');

      // ✅ assign directly as array, not JSON string
      user.favorites_sidebar_menu = payload.favorites || [];

      await this.userRepository.save(user);

      return { success: true, favorites: user.favorites_sidebar_menu };
    } catch (err) {
      console.error('Error updating user favorites:', err);
      throw new Error('Failed to update favorites');
    }
  }

  async getFavourateMenuOfUser(userId: number) {
    try {
      const [user, total] = await this.dataSource
        .getRepository(User)
        .findAndCount({
          where: { user_id: userId },
          select: ['user_id', 'favorites_sidebar_menu'],
          take: 1,
        });

      if (total === 0 || !user.length) {
        throw new Error('User not found');
      }

      return user[0].favorites_sidebar_menu || [];
    } catch {
      throw new Error('Failed to fetch favorites');
    }
  }
}
