import { memberInitials } from "../roles";

type AvatarPerson = {
  full_name: string;
  email?: string;
  username?: string;
  profile_image_url?: string | null;
};

type MemberAvatarProps = {
  person: AvatarPerson;
  colorIndex?: number;
  className?: string;
  profileImageUrl?: string | null;
};

/** Foto de una persona con sus iniciales como respaldo si no existe o falla. */
export function MemberAvatar({
  person,
  colorIndex = 0,
  className = "",
  profileImageUrl = person.profile_image_url,
}: MemberAvatarProps) {
  return (
    <span className={`member-badge member-${colorIndex % 4} ${className}`.trim()}>
      {memberInitials(person)}
      {profileImageUrl && (
        <img
          key={profileImageUrl}
          src={profileImageUrl}
          alt=""
          aria-hidden="true"
          onError={(event) => { event.currentTarget.hidden = true; }}
        />
      )}
    </span>
  );
}
